// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Pure helpers for `internal-package-contract init` (bin/scaffold.mjs): argument parsing, placeholder rendering,
// lockfile pin reading and template discovery. Nothing here touches the filesystem except listing a template
// directory, so each piece is tested on its own.

import { lockEntry } from "./package-name.mjs"
import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"

/**
 * Placeholders a template may use: `{{name}}`, `{{repo}}`, `{{owner}}`, `{{description}}`, `{{year}}`,
 * and the pins of this package: `{{ipcRef}}` (the release tag, e.g. `v0.8.1`), `{{ipcVersion}}` (the same
 * release as an npm version, `0.8.1`) and `{{ipcSha}}` (the commit that tag points at: what a workflow `uses:`
 * line is pinned to).
 */
const PLACEHOLDER =
  /\{\{(name|repo|owner|ownerLower|description|year|ipcRef|ipcSha|ipcVersion)\}\}/g

const VALUE_FLAGS = ["name", "owner", "description"]

/**
 * The flags `init` was given. It is reached two ways: `bin/contract.mjs init ...`, the documented
 * command, where the subcommand name itself is the first argument, and `bin/scaffold.mjs ...` directly.
 * @param {readonly string[]} argv - the full `process.argv`.
 * @returns {string[]} everything after the script, without the subcommand name.
 */
export function getInitFlags(argv) {
  return argv.slice(argv[2] === "init" ? 3 : 2)
}

/**
 * @param {readonly string[]} argv - the arguments after the script name.
 * @returns {{ force: boolean, noGithub?: boolean, name?: string, owner?: string, description?: string, errors: string[] }}
 */
export function parseInitArgs(argv) {
  const result = { force: false, errors: [] }
  let consumed = false
  for (const [index, arg] of argv.entries()) {
    // The previous flag took this argument as its value.
    if (consumed) {
      consumed = false
      continue
    }
    if (arg === "--force") {
      result.force = true
      continue
    }
    if (arg === "--no-github") {
      result.noGithub = true
      continue
    }
    const match = /^--([a-z]+)(?:=(.*))?$/.exec(arg)
    const flag = match?.[1]
    if (!VALUE_FLAGS.includes(flag)) {
      result.errors.push(`Unknown argument ${JSON.stringify(arg)}.`)
      continue
    }
    const inline = match[2]
    const value = inline ?? argv[index + 1]
    if (value === undefined || value === "" || (inline === undefined && value.startsWith("--"))) {
      result.errors.push(`--${flag} needs a value.`)
      continue
    }
    if (inline === undefined) consumed = true
    result[flag] = value
  }
  return result
}

const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/

/**
 * @param {string} name - a candidate npm package name.
 * @returns {string | undefined} a problem description, or `undefined` when valid.
 */
export function validatePackageName(name) {
  if (name.length > 214) return "A package name must be 214 characters or fewer."
  if (!PACKAGE_NAME.test(name)) {
    return `${JSON.stringify(name)} is not a valid npm package name (lowercase letters, digits, "-", ".", "_", "~", optionally scoped as @scope/name).`
  }
  return undefined
}

/**
 * @param {{ name: string, owner: string, description?: string, year?: number, ipcRef?: string, ipcSha?: string }} input
 * @returns {{ name: string, repo: string, owner: string, ownerLower: string, description: string, year: string, ipcRef: string, ipcVersion: string, ipcSha: string }}
 */
export function buildVars({
  name,
  owner,
  description,
  year = new Date().getFullYear(),
  ipcRef = "main",
  ipcSha = "",
}) {
  return {
    name,
    // Without a slash `indexOf` is -1, so the whole name is kept.
    repo: name.slice(name.indexOf("/") + 1),
    owner,
    ownerLower: owner.toLowerCase(),
    description: description ?? `TODO: describe ${name}.`,
    year: String(year),
    ipcRef,
    ipcVersion: ipcRef.replace(/^v/u, ""),
    ipcSha,
  }
}

const FULL_SHA = /#([0-9a-f]{40})$/u

/**
 * The commit of this package a consumer's lockfile pinned, read from the lockfile entry for the
 * git dependency (`resolved: "git+ssh://git@github.com/.../internal-package-contract.git#<sha>"`).
 * @param {string | undefined} lockText - the consumer's `package-lock.json`, if it has one.
 * @returns {string | undefined} the 40-hex commit, or `undefined` when the lockfile does not pin one.
 */
export function getShaFromLockfile(lockText) {
  try {
    // No lockfile (`undefined`) fails to parse, which is the same answer as no pin.
    const lock = JSON.parse(lockText)
    // Stryker disable next-line OptionalChaining: this whole block answers `undefined` for any failure, so a missing level that throws and one that is skipped are the same
    const entry = lockEntry(lock)
    // Stryker disable next-line OptionalChaining: the match may be null, and a missing match throws here and is caught, which answers undefined just as the skipped access does
    return FULL_SHA.exec(entry?.resolved)?.[1]
  } catch {
    // Not JSON: no pin to read, below.
  }
  return undefined
}

/** Where this package's releases are tagged; a release `X.Y.Z` is the tag `vX.Y.Z`. */
export const RELEASE_REPOSITORY = "https://github.com/MaverickCER/internal-package-contract.git"

/**
 * @param {string | undefined} lockText - the consumer's package-lock.json text.
 * @returns {string | undefined} the installed version of this package when the lockfile resolved it from the npm
 *   registry, else undefined (a git dependency, no lockfile, or no entry).
 */
export function getRegistryVersion(lockText) {
  try {
    const { resolved, version } = lockEntry(JSON.parse(lockText))
    if (resolved.startsWith("https://registry.npmjs.org/")) return version
  } catch {
    // No lockfile, no entry, or an entry with no source: not installed from the registry.
  }
  return undefined
}

/**
 * Asks GitHub which commit a release tag names, peeling an annotated tag to its commit.
 * @param {string} version - the release, such as `0.22.0`.
 * @param {(args: readonly string[]) => { status: number | null, stdout: string }} [git] - runs git; a test seam.
 * @returns {string | undefined} the full commit SHA, or undefined when git cannot reach GitHub or the tag is absent.
 */
export function tagCommit(
  version,
  git = (args) => spawnSync("git", args, { encoding: "utf8", timeout: 30_000 }),
) {
  // Stryker disable next-line Regex: a version that is not x.y.z (with an optional prerelease) names no release tag
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(version)) return undefined
  const tag = `refs/tags/v${version}`
  const run = git(["ls-remote", "--", RELEASE_REPOSITORY, tag, `${tag}^{}`])
  if (run.status !== 0) return undefined
  const lines = run.stdout.split("\n").map((line) => line.split("\t"))
  const peeled = lines.find(([, ref]) => ref === `${tag}^{}`)?.[0]
  const plain = lines.find(([, ref]) => ref === tag)?.[0]
  const sha = peeled ?? plain
  return /^[0-9a-f]{40}$/u.test(String(sha)) ? sha : undefined
}

/**
 * The commit of this package to pin workflows at: the one package-lock.json resolved for a git dependency, or, for
 * an install from the npm registry, the commit its release tag names.
 * @param {string | undefined} lockText - the consumer's package-lock.json text.
 * @param {(version: string) => string | undefined} [lookup] - finds a release tag's commit; a test seam.
 * @returns {string | undefined} the full commit SHA, or undefined when neither source gives one.
 */
export function releaseCommit(lockText, lookup = tagCommit) {
  const fromLock = getShaFromLockfile(lockText)
  if (fromLock !== undefined) return fromLock
  const version = getRegistryVersion(lockText)
  return version === undefined ? undefined : lookup(version)
}

/**
 * Builds the variables for the pins of this package a scaffolded workflow or `package.json`
 * carries. A workflow that calls a reusable workflow of this repository is pinned by commit SHA,
 * never by a branch. Otherwise anyone who can push to `main` here could publish every consumer.
 * @param {{ version: string, sha: string | undefined }} input
 * @returns {{ ipcRef: string, ipcVersion: string, ipcSha: string }} `ipcSha` is empty when no commit could be
 *   resolved.
 */
export function buildPinVars({ version, sha }) {
  return { ipcRef: `v${version}`, ipcVersion: version, ipcSha: sha ?? "" }
}

/**
 * @param {string} text - template text containing `{{placeholder}}`s.
 * @param {Readonly<Record<string, string>>} vars - see {@link buildVars}.
 * @returns {string} the text with every known placeholder replaced; unknown `{{...}}` text is left alone.
 */
export function render(text, vars) {
  return text.replace(PLACEHOLDER, (_match, key) => vars[key])
}

/**
 * Renders a JSON template by substituting inside its string VALUES, so a description containing a
 * quote or backslash can never corrupt the document.
 * @param {string} text - JSON text.
 * @param {Readonly<Record<string, string>>} vars - see {@link buildVars}.
 * @returns {string} pretty-printed JSON with a trailing newline.
 */
export function renderJson(text, vars) {
  const walk = (value) => {
    if (typeof value === "string") return render(value, vars)
    if (Array.isArray(value)) return value.map(walk)
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry)]))
    }
    return value
  }
  return `${JSON.stringify(walk(JSON.parse(text)), null, 2)}\n`
}

/**
 * @param {string} dir - an absolute directory.
 * @returns {string[]} every file below it as a posix-style relative path, sorted.
 */
export function listTemplateFiles(dir) {
  const walk = (current) =>
    readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(current, entry.name)
      return entry.isDirectory() ? walk(full) : [path.relative(dir, full).split(path.sep).join("/")]
    })
  return walk(dir).sort()
}

/**
 * The files `bin/scaffold.mjs` writes into every package, in the order it writes them, as a template path and a
 * destination. A `pinned` file names a commit of this package, so it is written only once a lockfile names one.
 * `init --dry-run` lists the same table, so the plan and the run cannot differ.
 * @type {readonly { from: string, to: string, pinned?: boolean }[]}
 */
export const SCAFFOLD_FILES = [
  { from: "gitignore", to: ".gitignore" },
  { from: "gitattributes", to: ".gitattributes" },
  { from: "editorconfig", to: ".editorconfig" },
  { from: "gitmessage", to: ".gitmessage" },
  { from: "contract.yml", to: ".github/workflows/contract.yml" },
  { from: "release.yml", to: ".github/workflows/release.yml", pinned: true },
  {
    from: "package/.github/workflows/scorecard.yml",
    to: ".github/workflows/scorecard.yml",
  },
  {
    from: "package/.github/workflows/dependency-advisories.yml",
    to: ".github/workflows/dependency-advisories.yml",
  },
  {
    from: "package/.github/workflows/sync-internal-package-contract.yml",
    to: ".github/workflows/sync-internal-package-contract.yml",
    pinned: true,
  },
  { from: "dependabot.yml", to: ".github/dependabot.yml" },
  { from: "codeowners", to: "CODEOWNERS" },
  { from: "security.md", to: "SECURITY.md" },
  { from: "contributing.md", to: "CONTRIBUTING.md" },
  { from: "benchmarks/README.md", to: "benchmarks/README.md" },
  { from: "benchmarks/WRITING-BENCHMARKS.md", to: "benchmarks/WRITING-BENCHMARKS.md" },
  { from: "benchmarks/READING-BENCHMARKS.md", to: "benchmarks/READING-BENCHMARKS.md" },
]
