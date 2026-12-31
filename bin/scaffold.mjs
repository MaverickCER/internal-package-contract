// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The file-writing half of `internal-package-contract init`. It is not a command of its own: `scripts/init/run.mjs`
// (a new package) and `scripts/init/existing.mjs` (an existing one) run it. A new package runs it twice, because
// the workflows that pin a commit can only be written once the lockfile names one.
//
// It writes the hygiene files, the contract, release, Scorecard and pin-sync workflows, the benchmark guides, an
// `.nvmrc`, the `contract` script and, with `--name`, every file of `template/package`. A file that exists is
// left alone unless `--force` is passed. It then points git at the bundled hooks and, unless `--no-github` is
// passed, applies branch protection through `gh`. A missing or signed-out `gh` is reported, never a failure.
//
// It also writes `.repo-contract/exceptions/environment.json` with one dated record,
// `environment:SecuritySocket:no-key`. A new package has no Socket token, and the CI run is `--strict`, so that
// record is what keeps the first run green while the token decision is still open. An existing registry is kept.

import { sync as spawnSync } from "cross-spawn"
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { run as runGenerate } from "../scripts/generate/run.mjs"
import { COPIES, getDocHeader } from "../scripts/managed-files/inspect.mjs"
import { resolveOwnerRepo } from "../scripts/github-repo.mjs"
import { applyRulesetPlan, createGhClient, planRuleset } from "../scripts/github/ruleset.mjs"
import {
  buildPinVars,
  buildVars,
  listTemplateFiles,
  getInitFlags,
  parseInitArgs,
  render,
  renderJson,
  releaseCommit,
  SCAFFOLD_FILES,
  validatePackageName,
} from "../scripts/init-lib.mjs"
import { writeFileAtomic } from "../scripts/write-file-atomic.mjs"

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CWD = process.cwd()
const ARGS = parseInitArgs(getInitFlags(process.argv))
const FORCE = ARGS.force
const DONE = []
const SKIPPED = []

const USAGE = `Usage: internal-package-contract init [--name <package-name> [--owner <github-owner>] [--description <text>]] [--force] [--no-github]

  Without --name: scaffolds repo-hygiene files and git wiring only.
  With --name:    ALSO scaffolds a complete, working package (package.json, src/, test/, tsup/tsconfig/
                  eslint/prettier/knip/stryker/typedoc/vitest configs, governance docs, GitHub
                  templates and workflows), replacing {{name}}/{{repo}}/{{owner}}/{{description}}/{{year}}.
                  --owner defaults to the origin remote's owner, else MaverickCER.
  --force:        overwrite files that already exist.
  --no-github:    do not touch the repository's settings (branch protection); the default applies them
                  when the gh CLI is installed and signed in.
`

/**
 * The commit of this package to pin scaffolded workflows at: what the consumer's lockfile resolved (for an
 * install from npm, the commit its release tag names), else the checkout this CLI is running from. `undefined`
 * when none is known.
 */
function resolveIpcSha() {
  let lockText
  try {
    lockText = readFileSync(path.join(CWD, "package-lock.json"), "utf8")
  } catch {
    lockText = undefined
  }
  const fromLock = releaseCommit(lockText)
  if (fromLock !== undefined) return fromLock
  const head = spawnSync("git", ["-C", PACKAGE_ROOT, "rev-parse", "HEAD"], { encoding: "utf8" })
  const sha = head.status === 0 ? head.stdout.trim() : ""
  return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined
}

const IPC_VERSION = JSON.parse(
  readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"),
).version
const PINS = buildPinVars({ version: IPC_VERSION, sha: resolveIpcSha() })

const NAME_PROBLEM = ARGS.name === undefined ? undefined : validatePackageName(ARGS.name)
if (ARGS.errors.length > 0 || NAME_PROBLEM !== undefined) {
  for (const problem of [...ARGS.errors, ...(NAME_PROBLEM === undefined ? [] : [NAME_PROBLEM])]) {
    process.stderr.write(`${problem}\n`)
  }
  process.stderr.write(`\n${USAGE}`)
  process.exit(1)
}

/** The documents this package keeps current in every package it scaffolds, by destination. */
const MANAGED_DOCS = new Map(
  COPIES.filter((copy) => copy.kind === "doc").map((copy) => [copy.to, copy]),
)

/** Writes `template/package/<rel>` to `<cwd>/<rel>` with placeholders rendered, unless it exists (or --force). */
function scaffoldPackageFile(rel, vars) {
  const dest = path.join(CWD, rel)
  if (existsSync(dest) && !FORCE) {
    SKIPPED.push(`${rel} (exists)`)
    return
  }
  const source = readFileSync(path.join(PACKAGE_ROOT, "template", "package", rel), "utf8")
  mkdirSync(path.dirname(dest), { recursive: true })
  const managed = MANAGED_DOCS.get(rel)
  writeFileAtomic(
    dest,
    rel.endsWith(".json") && rel === "package.json"
      ? renderJson(source, vars)
      : `${managed === undefined ? "" : getDocHeader(managed.from)}${render(source, vars)}`,
  )
  DONE.push(rel)
}

if (ARGS.name !== undefined) {
  const owner = ARGS.owner ?? resolveOwnerRepo(CWD)?.owner ?? "MaverickCER"
  const vars = buildVars({ name: ARGS.name, owner, description: ARGS.description, ...PINS })
  for (const rel of listTemplateFiles(path.join(PACKAGE_ROOT, "template", "package"))) {
    // A workflow that calls one of this repository's reusable workflows is pinned by commit SHA; with
    // no SHA to pin it to, writing it would only produce a workflow that cannot run.
    if (PINS.ipcSha === "" && rel.endsWith("sync-internal-package-contract.yml")) {
      SKIPPED.push(`${rel} (no commit of internal-package-contract to pin it to; see below)`)
      continue
    }
    scaffoldPackageFile(rel, vars)
  }
  // The scaffold's own documents carry generated regions; fill them now so the first `GeneratedRegions` run
  // finds them current. The package's Prettier configuration imports this package, which is not installed yet,
  // so the defaults format them: the same text, since a table is aligned the same way under any setting here.
  const generated = []
  const code = await runGenerate({
    argv: [],
    cwd: CWD,
    io: { writeOut: (text) => generated.push(text), writeError: (text) => generated.push(text) },
    hooks: {
      formatOptions: () => Promise.resolve({}),
    },
  })
  if (code === 0) DONE.push("generated regions (docs/surface.json)")
  else SKIPPED.push(`generated regions (${generated.join(" ").trim()})`)
}

/** Copy `template/<from>` to `<cwd>/<to>` unless it exists (or --force). */
function scaffold(from, to) {
  const dest = path.join(CWD, to)
  if (existsSync(dest) && !FORCE) {
    SKIPPED.push(`${to} (exists)`)
    return
  }
  mkdirSync(path.dirname(dest), { recursive: true })
  // A managed document (the benchmark guides) starts with the managed marker, as `sync` wants it.
  const managed = MANAGED_DOCS.get(to)
  if (managed === undefined) copyFileSync(path.join(PACKAGE_ROOT, "template", from), dest)
  else
    writeFileAtomic(
      dest,
      `${getDocHeader(managed.from)}${readFileSync(path.join(PACKAGE_ROOT, "template", from), "utf8")}`,
    )
  DONE.push(to)
}

/** Like {@link scaffold}, with the pin placeholders (`{{ipcRef}}`, `{{ipcSha}}`) rendered. */
function scaffoldRendered(from, to) {
  const dest = path.join(CWD, to)
  if (existsSync(dest) && !FORCE) {
    SKIPPED.push(`${to} (exists)`)
    return
  }
  mkdirSync(path.dirname(dest), { recursive: true })
  const text = readFileSync(path.join(PACKAGE_ROOT, "template", from), "utf8")
  writeFileAtomic(dest, render(text, { ipcRef: PINS.ipcRef, ipcSha: PINS.ipcSha }))
  DONE.push(to)
}

// The benchmarking guides ship with every package, with or without --name: one explains how to write
// and document benchmarks, the other how to read them.
for (const file of SCAFFOLD_FILES) {
  if (file.pinned !== true) scaffold(file.from, file.to)
  else if (PINS.ipcSha === "") {
    SKIPPED.push(
      `${file.to} (it is pinned to a commit of internal-package-contract, and none could be resolved: run \`npm install\` so the lockfile pins one, then \`init\` again)`,
    )
  } else scaffoldRendered(file.from, file.to)
}

// .nvmrc: mirror this package's own supported Node.
const NVMRC_DEST = path.join(CWD, ".nvmrc")
if (!existsSync(NVMRC_DEST) || FORCE) {
  let node = "24\n"
  try {
    node = readFileSync(path.join(PACKAGE_ROOT, ".nvmrc"), "utf8")
  } catch {
    /* default */
  }
  writeFileAtomic(NVMRC_DEST, node)
  DONE.push(".nvmrc")
} else {
  SKIPPED.push(".nvmrc (exists)")
}

// .repo-contract/exceptions/environment.json: a new package has no Socket API token yet, and in CI the
// contract runs --strict, where a check that could not run fails unless this registry says why. This
// record keeps day one green and expires in 90 days, so the token decision is forced, not forgotten.
// A package that already has the registry keeps it as it is.
const ENVIRONMENT_REGISTRY = path.join(CWD, ".repo-contract", "exceptions", "environment.json")
if (!existsSync(ENVIRONMENT_REGISTRY) || FORCE) {
  const expires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  mkdirSync(path.dirname(ENVIRONMENT_REGISTRY), { recursive: true })
  writeFileAtomic(
    ENVIRONMENT_REGISTRY,
    `${JSON.stringify(
      {
        exceptions: [
          {
            id: "environment:SecuritySocket:no-key",
            version: 2,
            justification:
              "This package was just scaffolded and has no Socket.dev API token yet, so the SecuritySocket scan cannot run in CI. The rest of the contract runs; the supply-chain score is unchecked until a token exists.",
            check: "SecuritySocket",
            code: "no-key",
            ruleBroken:
              "A check that could not run fails the CI gate unless a record says why that is acceptable.",
            attempted:
              "Nothing yet: the repository secret SOCKET_SECURITY_API_KEY has not been created.",
            constraint:
              "A Socket.dev token belongs to a person or an organization and cannot be scaffolded.",
            whyPreferable:
              "A red first CI run teaches an adopter the exception schema before it teaches them the package; a dated record teaches the decision instead.",
            residualRisk:
              "Alerts on this package's dependencies are not scored until a token exists; npm audit (SecurityDeps) still runs.",
            revisitWhen:
              "A SOCKET_SECURITY_API_KEY repository secret exists (then delete this record), or this record expires.",
            expires,
          },
        ],
      },
      null,
      2,
    )}\n`,
  )
  DONE.push(
    ".repo-contract/exceptions/environment.json (SecuritySocket:no-key, expires " + expires + ")",
  )
} else {
  SKIPPED.push(".repo-contract/exceptions/environment.json (exists)")
}

// package.json: ensure the `contract` script.
const PKG_PATH = path.join(CWD, "package.json")
try {
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"))
  pkg.scripts ??= {}
  if (pkg.scripts.contract !== "internal-package-contract") {
    pkg.scripts.contract = "internal-package-contract"
    writeFileAtomic(PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`)
    DONE.push('package.json scripts.contract = "internal-package-contract"')
  } else {
    SKIPPED.push("package.json scripts.contract (already set)")
  }
} catch {
  SKIPPED.push("package.json (could not read/update; add the `contract` script manually)")
}

// git wiring: hooks + commit template. Prefer the in-repo install path
// (git resolves core.hooksPath relative to the repo root); fall back to the
// package's absolute hooks dir when it is not installed under the consumer yet.
const IN_REPO = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: CWD }).status === 0
if (IN_REPO) {
  const installedHooks = path.join(
    CWD,
    "node_modules",
    "@maverickcer",
    "internal-package-contract",
    "hooks",
  )
  const hooksPath = existsSync(installedHooks)
    ? "node_modules/@maverickcer/internal-package-contract/hooks"
    : path.join(PACKAGE_ROOT, "hooks")
  spawnSync("git", ["config", "core.hooksPath", hooksPath], { cwd: CWD })
  spawnSync("git", ["config", "commit.template", ".gitmessage"], { cwd: CWD })
  DONE.push(`git core.hooksPath -> ${hooksPath}`, "git commit.template -> .gitmessage")
} else {
  SKIPPED.push("git config (not a git repo; run `git init` then re-run)")
}

// GitHub branch protection. Idempotently ensure the default branch blocks deletion and force-pushes,
// cannot be merged into without a PR, requires the `contract` status check (strict) before a merge,
// and requires review threads to be resolved (so CodeRabbit's and humans' findings block until
// answered). `required_approving_review_count: 0` still forces every change through a PR, without
// requiring a second reviewer on a solo-maintained repo.
// Best-effort, like everything else here: skipped with a warning, never a
// hard failure, when `gh` isn't installed/authenticated or the remote isn't
// a recognizable GitHub repo. `checks/branch-protection.ts` verifies this
// same state on every `npm run contract`, so it can't silently regress once
// set up. See that check's companion `scripts/check-branch-protection.mjs`
// for the read-only equivalent of the resolution logic below.
function getUpsertBranchProtection() {
  const client = createGhClient(CWD)
  const outcome = applyRulesetPlan(planRuleset({ client, cwd: CWD }), client)
  if ("done" in outcome) DONE.push(outcome.done)
  else SKIPPED.push(outcome.skipped)
}

if (ARGS.noGithub) {
  SKIPPED.push("GitHub branch protection (--no-github: no repository setting was changed)")
} else {
  getUpsertBranchProtection()
}

process.stdout.write("\ninternal-package-contract init\n\n")
for (const d of DONE) process.stdout.write(`  + ${d}\n`)
for (const s of SKIPPED) process.stdout.write(`  · ${s}\n`)
process.stdout.write(
  "\nNext: `npm install` (if internal-package-contract isn't a devDependency yet), then `npm run contract`.\n",
)
