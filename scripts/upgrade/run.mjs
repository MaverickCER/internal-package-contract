// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract upgrade <vX.Y.Z>`: moves a package to a release of this one and brings everything
// that release owns up to date, in one command.
//
// Moving the pin is the small part. The release also changes files the package carries:
//   - the workflows that call its reusable workflows (pinned by commit);
//   - the managed copies and documents, and the generated regions;
//   - the agent skill, docs/ENVIRONMENT.md, the landing page and the benchmark guides.
//
// Done by hand, that is several commands in the right order. A package that misses one fails its
// own contract on the next run. This runs them, stops at the first that fails, and leaves the
// result as uncommitted changes for a person to review. The API and surface baselines are left
// alone: they follow the package's own releases, not this one's.
//
// Every step after the install runs the installed release's `bin/contract.mjs`, never this file's own commands.
// The code running here is the release being replaced, and each file must come out as the new release writes it. It refuses to start while package.json, the lockfile or the
// workflows have uncommitted changes. It moves a `github:` dependency to the release's tag, and a dependency from the
// npm registry to the release's version; the workflows are then pinned to the commit that tag names.

import { sync as spawnSync } from "cross-spawn"
import { spawnSync as gitSync } from "node:child_process"
import { QUERY_LIMIT_MS, STEP_LIMIT_MS } from "../command-limits.mjs"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { spawnOptions } from "../contract-prepare.mjs"
import { releaseCommit, tagCommit } from "../init-lib.mjs"
import { CONFIG_KEY, PACKAGE_NAME, getStandardDependency } from "../package-name.mjs"
import { getIsRegistryDependency } from "../pin-consistency.mjs"
import { renameLegacyPackage } from "./rename.mjs"
import { getIsRepositorySlug } from "../spawn-guards.mjs"

const USAGE = "Usage: internal-package-contract upgrade <vX.Y.Z>\n"
/** The GitHub repository the reusable workflows live in; `uses:` lines name it, unscoped. */
const REPOSITORY_NAME = "internal-package-contract"
const TAG = /^v\d+\.\d+\.\d+$/

/** What a run must not overwrite: files it rewrites that a person may have edited and not committed. */
const REWRITTEN = ["package.json", "package-lock.json", ".github/workflows"]

/**
 * @param {string} cwd
 * @returns {string[] | undefined} the paths among {@link REWRITTEN} with uncommitted changes, or `undefined` when git
 *   could not say (no repository, git missing, or past its time limit).
 */
function getUncommitted(cwd) {
  const result = gitSync("git", ["status", "--porcelain", "--", ...REWRITTEN], {
    cwd,
    encoding: "utf8",
    timeout: QUERY_LIMIT_MS,
  })
  if (result.status !== 0) return undefined
  return result.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3))
}

/**
 * @param {string} cwd
 * @returns {string | undefined} the repository slug (`owner/name`) the package's dependency on this one points at.
 */
function getSourceSlug(cwd) {
  const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  const slug = getStandardDependency(manifest)?.spec.match(/^github:([^#]+)#/)?.[1]
  // The slug goes into an `npm install` command line, so only a repository name GitHub could have is used.
  return getIsRepositorySlug(slug) ? slug : undefined
}

/**
 * @param {string} spec - the registry pin, such as `^0.21.0`, or an alias such as `npm:<package>@^0.21.0`.
 * @returns {string} the npm flag that keeps the range operator of the registry pin: `--save-prefix=^` or `~`, and
 *   `--save-exact` for a pin without one.
 */
function savePrefix(spec) {
  const operator = /(?:^|@)([\^~])/u.exec(spec)?.[1]
  return operator === undefined ? "--save-exact" : `--save-prefix=${operator}`
}

/**
 * @param {string} cwd
 * @returns {string} the commit the lockfile now pins this package to, or an empty string.
 */
function getLockedSha(cwd, lookup) {
  return releaseCommit(readFileSync(path.join(cwd, "package-lock.json")).toString(), lookup) ?? ""
}

/**
 * @param {string} cwd
 * @returns {boolean} whether the package keeps an agent skill: it has `docs/skill.json`, or package.json turns
 *   on the `AgentSkill` check.
 */
export function getKeepsSkill(cwd) {
  if (existsSync(path.join(cwd, "docs", "skill.json"))) return true
  const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  const checks = manifest[CONFIG_KEY]?.checks
  return Array.isArray(checks) && checks.includes("AgentSkill")
}

/** The ESLint config files a package can have, in the order ESLint looks for them. */
const ESLINT_CONFIGS = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
]

/**
 * @param {string} cwd
 * @returns {string | undefined} the step that turns on the type-checked ESLint tier, when the package has an ESLint
 *   config that does not use `./eslint-typed` yet; otherwise `undefined`.
 */
export function getTypedTierStep(cwd) {
  const file = ESLINT_CONFIGS.find((name) => existsSync(path.join(cwd, name)))
  if (file === undefined) return undefined
  if (readFileSync(path.join(cwd, file)).toString().includes(`${PACKAGE_NAME}/eslint-typed`))
    return undefined
  return `${file} does not use the type-checked tier. Add \`import { createTypedConfig } from "${PACKAGE_NAME}/eslint-typed"\` and \`...createTypedConfig({ tsconfigRootDir: import.meta.dirname })\` after the baseline, then fix what \`npm run lint\` reports (MIGRATING.md, "To 0.22.0").`
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string} where - the folder to run in.
 * @param {(command: string, args: string[], options: object) => { status: number | null, error?: unknown }} [spawn] - how
 *   to run it; a test seam.
 * @returns {number | null} the exit code, or `null` when the command did not run to the end.
 */
export function runCommand(command, args, where, spawn = spawnSync) {
  // A step stopped at its limit ends with an error, so it is reported as not having run to the end.
  const ran = spawn(command, args, { ...spawnOptions(where), timeout: STEP_LIMIT_MS })
  // On Windows a command that is not there is reported as exit code 1 together with an error; it did not run.
  return ran.error ? null : ran.status
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv - what follows `upgrade`.
 * @param {string} options.cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{ spawn?: (command: string, args: string[], cwd: string) => number | null, lookup?: (version: string) => string | undefined, rename?: (cwd: string) => { changed: string[] } | { error: string } }} [options.hooks]
 *   - test seams for running commands, for finding the commit a release tag names, and for renaming the old
 *   dependency name.
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks = {} }) {
  const spawn = hooks.spawn ?? runCommand
  const tag = argv[0]
  if (argv.length !== 1 || !TAG.test(tag)) {
    io.writeError(`[upgrade] expected one release tag such as v0.12.0.\n${USAGE}`)
    return 2
  }
  if (
    !existsSync(path.join(cwd, "package.json")) ||
    !existsSync(path.join(cwd, "package-lock.json"))
  ) {
    io.writeError("[upgrade] needs a package.json and a package-lock.json in this directory.\n")
    return 1
  }
  const slug = getSourceSlug(cwd)
  const fromRegistry = getIsRegistryDependency(
    readFileSync(path.join(cwd, "package.json")).toString(),
  )
  if (slug === undefined && !fromRegistry) {
    io.writeError(
      `[upgrade] ${PACKAGE_NAME} is not a devDependency here (from npm or a github: one), so there is no release to move it to. Add it with \`npm install --save-dev ${PACKAGE_NAME}\`.\n`,
    )
    return 1
  }
  const dirty = getUncommitted(cwd)
  if (dirty === undefined) {
    io.writeError(
      "[upgrade] git could not list the uncommitted changes here, so upgrade does not know what it would overwrite. Run `npx internal-package-contract doctor` first, then run `git status` in this folder, fix what it reports, and run upgrade again.\n",
    )
    return 1
  }
  if (dirty.length > 0) {
    io.writeError(
      `[upgrade] commit or stash these first, since the upgrade rewrites them:\n${dirty.map((file) => `- ${file}`).join("\n")}\n`,
    )
    return 1
  }

  // Found above, or the run would have stopped there.
  const { spec, legacy } = getStandardDependency(
    JSON.parse(readFileSync(path.join(cwd, "package.json")).toString()),
  )
  if (legacy) {
    const renamed = (hooks.rename ?? renameLegacyPackage)(cwd)
    if ("error" in renamed) {
      io.writeError(`[upgrade] stopped: ${renamed.error}\n`)
      return 1
    }
    io.writeOut(
      `[upgrade] from 0.22.0 the standard is installed as ${PACKAGE_NAME}, so this renamed the dependency and its import specifiers in: ${renamed.changed.join(", ")}. The "${CONFIG_KEY}" settings key and the \`${CONFIG_KEY}\` command keep their names.\n`,
    )
  }

  const bin = path.join("node_modules", PACKAGE_NAME, "bin", "contract.mjs")
  /** @type {[string, string, string[]][]} */
  const steps = [
    [
      `install ${PACKAGE_NAME} ${tag}`,
      "npm",
      [
        "install",
        "--save-dev",
        "--ignore-scripts",
        // npm saves `^x.y.z` by default; a registry pin keeps the operator it had (none for an exact pin).
        ...(fromRegistry ? [savePrefix(spec)] : []),
        fromRegistry ? `${PACKAGE_NAME}@${tag.slice(1)}` : `${PACKAGE_NAME}@github:${slug}#${tag}`,
      ],
    ],
  ]
  /** @param {string} label @param {string[]} args */
  const getContract = (label, args) => steps.push([label, "node", [bin, ...args]])

  const execute = (/** @type {[string, string, string[]]} */ [label, command, args]) => {
    io.writeOut(`[upgrade] ${label}\n`)
    const status = spawn(command, args, cwd)
    if (status === 0) return true
    const why =
      status === null
        ? `did not run to the end: \`${command}\` could not start, or ran past the ${String(STEP_LIMIT_MS / 60_000)}-minute step limit. Check that \`${command}\` is on PATH and the network answers, then run upgrade again`
        : "failed. Fix what it printed above, then run upgrade again"
    io.writeError(
      `[upgrade] stopped: "${label}" ${why}. Nothing is committed; \`git restore .\` undoes the run.\n`,
    )
    return false
  }
  if (!execute(steps[0])) return 1

  const sha = getLockedSha(cwd, hooks.lookup ?? tagCommit)
  if (fromRegistry && sha === "" && existsSync(path.join(cwd, ".github", "workflows"))) {
    io.writeError(
      `[upgrade] stopped: git could not read which commit the tag ${tag} names at github.com/MaverickCER/internal-package-contract, so the workflows cannot be pinned. Check that git can reach github.com, then run upgrade again. Nothing is committed; \`git restore .\` undoes the run.\n`,
    )
    return 1
  }
  const rest = []
  if (sha !== "" && existsSync(path.join(cwd, ".github", "workflows"))) {
    rest.push([
      "re-pin the workflows that call its reusable workflows",
      "node",
      [
        path.join("node_modules", PACKAGE_NAME, "scripts", "repin-workflows.mjs"),
        REPOSITORY_NAME,
        sha,
        tag,
      ],
    ])
  }
  getContract("bring the managed files up to date", ["sync", "--apply", "--update"])
  // `generate` changes nothing when every region is current, so it always runs.
  getContract("regenerate the generated regions", ["generate"])
  if (getKeepsSkill(cwd)) getContract("regenerate the agent skill", ["skill"])
  if (existsSync(path.join(cwd, "ci", "env.schema.ts"))) {
    getContract("regenerate docs/ENVIRONMENT.md", ["env"])
  }
  if (existsSync(path.join(cwd, "docs", "site.json"))) {
    getContract("regenerate the landing page", ["site"])
  }
  if (existsSync(path.join(cwd, "benchmarks"))) {
    getContract("copy the benchmark guides", ["sync-benchmark-guides"])
  }
  for (const step of [...rest, ...steps.slice(1)]) if (!execute(step)) return 1

  const typed = getTypedTierStep(cwd)
  if (typed !== undefined) io.writeOut(`[upgrade] ${typed}\n`)
  io.writeOut(
    `[upgrade] done. Review the changes, add a changeset, run the contract, and commit.\n`,
  )
  return 0
}
