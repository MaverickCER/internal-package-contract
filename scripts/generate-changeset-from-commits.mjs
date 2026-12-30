#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Gives every releasable commit on `main` since the last release a changeset: the hand-written one its own pull
// request added, or one generated here. `changeset version` then never runs with a silent "no changeset needed"
// gap. A commit is releasable when its Conventional Commit type changes what a user gets (`feat`, `fix`, `perf`,
// `revert`), when it is marked breaking, or when its body carries a `Changeset: <bump>` trailer. `chore`, `ci`,
// `docs`, `test`, `build`, `refactor` and `style`, and anything a bot authored (a benchmark refresh, a dependency
// re-pin), never become a release, so npm gets no empty releases. A commit that touches only `.github/` or
// `.vscode/` is exempt whatever its type. Below 1.0.0 a bump is deflated one level: breaking is `minor`, `feat`
// is `patch`.
//
// It runs from a consumer's own repository root: the reusable release workflow
// (`.github/workflows/release-npm-changesets.yml`), which every consumer's `release.yml` calls, invokes this file
// from node_modules. It assumes nothing beyond a git checkout and a package.json. When HEAD is the "chore:
// version packages" commit itself it writes nothing, because generating then would turn a publish run back into
// a version-bump run. With no release commit in history it anchors on the commit that added
// `.changeset/config.json`, so older history is never re-bumped.
//
// A `.changeset/*.md` file a commit's own diff added is left alone. It may say more, or force a higher bump,
// than the subject implies, and always wins over what this script would infer. The highest bump across all
// pending changesets is recorded in `.changeset/.release-bump.json`, which the workflow reads.

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "./write-file-atomic.mjs"
import { getIsEntryPoint } from "./entry-point.mjs"

const RECORD_SEP = "\x1e"
const FIELD_SEP = "\x1f"

// Commits that touch ONLY these path prefixes never ship in the published
// package: kept deliberately short (per the plan's own "can't become a
// loophole" instruction) so it can never quietly swallow a real behavior change.
const EXEMPT_PATH_PREFIXES = [".github/", ".vscode/"]

const SEVERITIES_HIGHEST_FIRST = ["major", "minor", "patch"]

/** The repository being processed; set by {@link generateChangesets} so the script is testable in-process. */
let root = process.cwd()

function getGit(args) {
  return execFileSync("git", args, { encoding: "utf8", cwd: root })
}

function readPackage() {
  return JSON.parse(readFileSync(path.join(root, "package.json")).toString())
}

// A squash merge (this workflow's own auto-merge step uses `gh pr merge --squash`)
// appends " (#123)" to the PR title when it becomes the commit subject on main:
// matching by prefix, not exact equality, is what actually finds these commits.
function getIsReleaseCommitSubject(subject) {
  return subject === "chore: version packages" || subject.startsWith("chore: version packages (#")
}

/**
 * Finds the commit range to scan: everything since the last "chore: version
 * packages" release commit, excluding HEAD itself. When HEAD IS that commit
 * (a publish-triggered run, immediately after the Version Packages PR merged),
 * returns `{ skip: true }`: there is nothing new to generate. Generating
 * anyway would reintroduce pending changesets that would wrongly turn this
 * publish run back into another version-bump run.
 */
function findRange() {
  const headSubject = getGit(["log", "-1", "--format=%s"]).trim()
  if (getIsReleaseCommitSubject(headSubject)) {
    return { skip: true }
  }

  const history = getGit(["log", "--format=%H" + FIELD_SEP + "%s", "HEAD"])
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(FIELD_SEP))

  for (let i = 1; i < history.length; i++) {
    if (getIsReleaseCommitSubject(history[i][1])) {
      return { anchor: history[i][0] }
    }
  }

  // No prior release commit exists at all: the first cycle since Changesets
  // was adopted here. Anchor on whichever commit added .changeset/config.json
  // so history predating this mechanism (already versioned some other way,
  // e.g. release-please) is never retroactively re-bumped.
  const adoptionLog = getGit([
    "log",
    "--diff-filter=A",
    "--format=%H",
    "--",
    ".changeset/config.json",
  ])
    .split("\n")
    .filter(Boolean)
  // The first commit to have added it is the last one listed; none at all leaves no anchor.
  return { anchor: adoptionLog.at(-1) }
}

function getChangedFiles(sha) {
  return getGit(["diff-tree", "--no-commit-id", "--name-only", "-r", sha])
    .split("\n")
    .filter(Boolean)
}

function getIsExempt(files) {
  return files.every((file) => EXEMPT_PATH_PREFIXES.some((prefix) => file.startsWith(prefix)))
}

function getAlreadyCovered(files) {
  return files.some((file) => /^\.changeset\/.*\.md$/.test(file) && !file.endsWith("README.md"))
}

/** Conventional Commit types that change what a user gets. Everything else is housekeeping. */
const RELEASABLE_TYPES = new Set(["feat", "fix", "perf", "revert"])

/** An author that is automation: its commits are bookkeeping unless they opt in explicitly. */
const BOT_AUTHOR = /\[bot\]|^github-actions|^dependabot|^renovate/i

/** `Changeset: patch|minor|major` in a commit body: an explicit, human opt-in to a release. */
const OPT_IN = /^Changeset:\s*(patch|minor|major)\s*$/im

function parseSubject(subject) {
  const match = subject.match(/^(\w+)(\([^)]*\))?(!)?:/)
  return { type: match?.[1], breaking: match?.[3] === "!" }
}

/**
 * The bump a commit asks for, or `null` when it is not releasable.
 *
 * While the package is below 1.0.0 the bump is DEFLATED one level (a breaking change is `minor`,
 * a `feat` is `patch`) the usual 0.x convention, and the reason a stray `feat!:` can never
 * publish 1.0.0 by itself. Crossing to 1.0.0 is a decision: it takes a human-authored `major`
 * changeset (or a `Changeset: major` trailer), and the release workflow then refuses to auto-merge
 * the version PR.
 * @param {string} subject
 * @param {string} body
 * @param {{ author?: string, preOne?: boolean }} [context]
 * @returns {"patch" | "minor" | "major" | null}
 */
export function bumpFor(
  subject,
  body,
  // Stryker disable next-line StringLiteral: any author that is not a bot's behaves the same as none
  { author = "", preOne = false } = {},
) {
  const optIn = OPT_IN.exec(body)?.[1]
  // The trailer is read without regard to case; the bump a changeset takes is lowercase.
  if (optIn) return optIn.toLowerCase()
  if (BOT_AUTHOR.test(author)) return null
  const { type, breaking } = parseSubject(subject)
  if (breaking || /BREAKING CHANGE:/.test(body)) return preOne ? "minor" : "major"
  if (type === "feat") return preOne ? "patch" : "minor"
  if (RELEASABLE_TYPES.has(type)) return "patch"
  return null
}

function listCommits(range) {
  const revRange = range.anchor ? `${range.anchor}..HEAD` : "HEAD"
  const raw = getGit([
    "log",
    "--no-merges",
    "--reverse",
    `--format=%H${FIELD_SEP}%an${FIELD_SEP}%s${FIELD_SEP}%b${RECORD_SEP}`,
    revRange,
  ])
  return raw
    .split(RECORD_SEP)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha, author, subject, body] = entry.split(FIELD_SEP)
      return { sha, author, subject, body }
    })
}

function writeChangeset(pkgName, sha, bump, subject) {
  const dir = path.join(root, ".changeset")
  mkdirSync(dir, { recursive: true })
  const name = `auto-${sha.slice(0, 12)}.md`
  const content = `---\n"${pkgName}": ${bump}\n---\n\n${subject}\n`
  writeFileAtomic(path.join(dir, name), content)
  // Always forward slashes: this is a repository-relative path that is logged and returned.
  return path.posix.join(".changeset", name)
}

function getHighestSeverityAcrossChangesets() {
  const dir = path.join(root, ".changeset")
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
  const bumps = new Set()
  for (const file of files) {
    const content = readFileSync(path.join(dir, file)).toString()
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/)
    if (!frontmatterMatch) continue
    for (const line of frontmatterMatch[1].split("\n")) {
      const bumpMatch = line.match(/:\s*(major|minor|patch)\s*$/)
      if (bumpMatch) bumps.add(bumpMatch[1])
    }
  }
  return SEVERITIES_HIGHEST_FIRST.find((level) => bumps.has(level)) ?? null
}

/** Whether the package is still below 1.0.0, where bumps are deflated. */
export function getIsPreOne(version) {
  return Number.parseInt(String(version).split(".")[0], 10) < 1
}

/**
 * Generates a changeset for each releasable commit that lacks one.
 * @param {string} [cwd] - the repository root.
 * @param {(line: string) => void} [log]
 * @returns {{ generated: number, files: string[] }}
 */
export function generateChangesets(cwd = process.cwd(), log = console.log) {
  root = cwd
  return runMain(log)
}

function runMain(log) {
  const range = findRange()
  if (range.skip) {
    log("HEAD is the release commit itself; nothing to generate.")
    return { generated: 0, files: [] }
  }

  const pkg = readPackage()
  const pkgName = pkg.name
  const preOne = getIsPreOne(pkg.version)
  const commits = listCommits(range)
  const files = []

  for (const { sha, author, subject, body } of commits) {
    // A commit with no changed files is exempt too: `every` over nothing is true.
    const changed = getChangedFiles(sha)
    if (getIsExempt(changed)) continue
    if (getAlreadyCovered(changed)) continue

    const bump = bumpFor(subject, body, { author, preOne })
    if (bump === null) {
      log(`Skipped ${sha.slice(0, 12)} (not a release): ${subject}`)
      continue
    }
    const file = writeChangeset(pkgName, sha, bump, subject)
    files.push(file)
    log(`Generated ${file} (${bump}) for ${sha.slice(0, 12)}: ${subject}`)
  }

  log(
    `Generated ${String(files.length)} changeset(s) from ${String(commits.length)} commit(s) since anchor.`,
  )
  if (preOne) log("Below 1.0.0: breaking changes bump minor, features bump patch.")

  const overallBump = getHighestSeverityAcrossChangesets()
  if (overallBump) {
    writeFileAtomic(
      path.join(root, ".changeset", ".release-bump.json"),
      `{ "bump": "${overallBump}" }\n`,
    )
    log(`Recorded overall bump severity: ${overallBump}`)
  }
  return { generated: files.length, files }
}

// Run only as a script, so the bump rules above can be imported and tested.
// Stryker disable BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  generateChangesets()
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression
