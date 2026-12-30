// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract commit-stage`: the fast part of a commit, run on the staged files alone and timed.
//
// Three steps, each on the staged files its tool reads: Prettier's check, ESLint, and secretlint. The commit message
// is linted by the `commit-msg` hook with `config/commitlint`. The step times add up to the duration the command
// prints, and a run over the budget (10 seconds unless `--budget-ms` says otherwise) fails, so "a small change commits
// quickly" is a number that can be read and a gate that can break. The `pre-commit` hook runs the wider, affected-scope
// contract; this command is the quick loop for a person or an agent before it.

import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { sync as spawnSync } from "cross-spawn"

/** How long the three steps may take together on a small change, in milliseconds. */
export const BUDGET_MS = 10_000

const USAGE = "Usage: internal-package-contract commit-stage [--budget-ms <milliseconds>]\n"
const SOURCE = /\.(?:[cm]?[jt]sx?)$/
const FORMATTED = /\.(?:[cm]?[jt]sx?|json|jsonc|md|ya?ml|css|html)$/
const SECRETLINT_CONFIG = /^(?:\.secretlintrc(?:\..+)?|secretlint\.config\..+)$/

/**
 * @param {string} cwd - the package.
 * @param {string} packageRoot - where this package is installed.
 * @returns {string[]} the arguments that scan with the rules `SecuritySecrets` uses, the package's own config included.
 */
export function getSecretScanArguments(cwd, packageRoot) {
  const own = readdirSync(cwd).find((name) => SECRETLINT_CONFIG.test(name))
  return [
    path.join(packageRoot, "scripts", "run-secretlint.mjs"),
    ...(own === undefined ? [] : ["--secretlintrc", path.join(cwd, own)]),
    // Everything after it is a file, whatever its name starts with.
    "--",
  ]
}

/**
 * @param {string} cwd - the package.
 * @param {string} packageRoot - where this package is installed.
 * @returns {{ name: string, accepts: (file: string) => boolean, command: string, args: string[] }[]} the steps, in order.
 */
export function getStepsFor(cwd, packageRoot) {
  return [
    {
      name: "format",
      accepts: (file) => FORMATTED.test(file),
      command: "prettier",
      args: ["--check"],
    },
    {
      name: "lint",
      accepts: (file) => SOURCE.test(file),
      command: "eslint",
      args: ["--no-warn-ignored"],
    },
    {
      name: "secrets",
      accepts: () => true,
      command: "node",
      args: getSecretScanArguments(cwd, packageRoot),
    },
  ]
}

/**
 * @param {string} cwd - the package.
 * @returns {string[]} every `node_modules/.bin` from the package up to the filesystem root, nearest first.
 */
export function getBinDirectories(cwd) {
  const parts = path.resolve(cwd).split(path.sep)
  return parts
    .map((_, up) => parts.slice(0, parts.length - up).join(path.sep) + path.sep)
    .map((dir) => path.join(dir, "node_modules", ".bin"))
    .filter((bin) => existsSync(bin))
}

/**
 * @param {string} cwd - the package.
 * @returns {string[]} the staged files that still exist, added, copied, modified or renamed.
 */
function getStagedFiles(cwd) {
  const listing = spawnSync(
    "git",
    ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
    { cwd },
  )
  return String(listing.stdout)
    .split("\0")
    .filter((name) => name !== "")
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function execute(command, args, cwd) {
  const env = {
    ...process.env,
    PATH: [...getBinDirectories(cwd), process.env.PATH].join(path.delimiter),
  }
  const result = spawnSync(command, args, { cwd, env })
  return { status: result.status, stdout: String(result.stdout), stderr: String(result.stderr) }
}

/** @param {number} ms @returns {string} the duration in seconds, to one decimal. */
const getSeconds = (ms) => `${(ms / 1000).toFixed(1)} s`

/**
 * @param {object} options
 * @param {string[]} options.argv - the arguments after the command.
 * @param {string} options.cwd - the package.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{
 *   packageRoot: string,
 *   staged?: (cwd: string) => string[],
 *   exec?: (command: string, args: string[], cwd: string) => { status: number | null, stdout: string, stderr: string },
 *   getNow?: () => number,
 * }} options.hooks - what a test replaces: the staged list, the tools and the clock.
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks }) {
  let budget = BUDGET_MS
  const words = argv.values()
  for (const word of words) {
    if (word === "--budget-ms") {
      const value = Number(words.next().value)
      if (!Number.isInteger(value) || value <= 0) {
        io.writeError(
          `commit-stage: --budget-ms needs a whole number of milliseconds above zero.\n${USAGE}`,
        )
        return 2
      }
      budget = value
    } else {
      io.writeError(`commit-stage: unknown argument ${word}.\n${USAGE}`)
      return 2
    }
  }
  const { staged = getStagedFiles, exec = execute, getNow = Date.now } = hooks
  const files = staged(cwd)
  if (files.length === 0) {
    io.writeOut(
      "[commit-stage] nothing is staged, so there is nothing to check. Stage a change with `git add`.\n",
    )
    return 0
  }
  const started = getNow()
  /** @type {{ name: string, ms: number }[]} */
  const timings = []
  for (const step of getStepsFor(cwd, hooks.packageRoot)) {
    const mine = files.filter((file) => step.accepts(file))
    if (mine.length === 0) continue
    const before = getNow()
    const result = exec(step.command, [...step.args, ...mine], cwd)
    const ms = getNow() - before
    timings.push({ name: step.name, ms })
    io.writeOut(
      `[commit-stage] ${step.name}: ${String(mine.length)} file${mine.length === 1 ? "" : "s"}, ${getSeconds(ms)}, ${result.status === 0 ? "ok" : "failed"}\n`,
    )
    if (result.status !== 0) {
      io.writeError(
        `${result.stdout}${result.stderr}[commit-stage] stopped: "${step.name}" failed. Fix what it printed, stage the fix, then run commit-stage again.\n`,
      )
      return 1
    }
  }
  const total = getNow() - started
  io.writeOut(`[commit-stage] ${getSeconds(total)} of the ${getSeconds(budget)} budget.\n`)
  if (total > budget) {
    const slowest = timings.reduce((a, b) => (b.ms > a.ms ? b : a))
    io.writeError(
      `[commit-stage] over budget: ${getSeconds(total)} against ${getSeconds(budget)}, and "${slowest.name}" took ${getSeconds(slowest.ms)}. Commit fewer files at once, or find why that step is slow.\n`,
    )
    return 1
  }
  return 0
}
