// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Where a benchmark suite's results live, and which copy the checks read.
//
// A suite is a folder under `benchmarks/` with its own `suite.mjs`, or the one suite a scaffolded package has,
// `benchmarks/suite.mjs` itself, named `ROOT_SUITE`. Only CI's figures are committed (`CI=true` or `CI=1`). A run
// on a developer's machine writes under `.benchmark-local/<suite>/` (`.benchmark-local/` for the root suite),
// which is never committed. `BenchmarkComplexity` and `BenchmarkCoverage` prefer
// the local results when both copies exist. So a local run can change what a local contract run judges, while
// CI sees only what is committed. A suite counts only when one of the two holds a `results.json`.

import { existsSync, readdirSync } from "node:fs"
import path from "node:path"

/** Where a local run writes, one folder per suite, at the repository root. */
export const LOCAL_DIRECTORY = ".benchmark-local"

/** The name of the suite at `benchmarks/suite.mjs`: joined to a path, it names `benchmarks/` itself. */
export const ROOT_SUITE = "."

/**
 * @param {string} suite - a suite's name, a folder under `benchmarks/` or `ROOT_SUITE`.
 * @param {string} file - a file in the suite's folder.
 * @returns {string} the file's path from the repository root, with forward slashes, as git and messages name it.
 */
export function getSuiteFile(suite, file) {
  return path.posix.join("benchmarks", suite, file)
}

/**
 * @param {Record<string, string | undefined>} env - the process environment.
 * @returns {boolean} whether this is a CI run, whose figures are the ones that are committed.
 */
export function getIsCi(env) {
  return env.CI === "true" || env.CI === "1"
}

/**
 * @param {string} suiteDirectory - a suite's own folder: `<root>/benchmarks/<suite>`, or `<root>/benchmarks` for the
 *   root suite.
 * @param {Record<string, string | undefined>} env - the process environment.
 * @returns {string} where a run writes its results by default: the suite's folder in CI, `.benchmark-local/<suite>`
 *   anywhere else, and `.benchmark-local` for the root suite, both at the repository root.
 */
export function getDefaultOutput(suiteDirectory, env) {
  if (getIsCi(env)) return suiteDirectory
  const parent = path.dirname(suiteDirectory)
  if (path.basename(parent) !== "benchmarks" && path.basename(suiteDirectory) === "benchmarks") {
    return path.join(parent, LOCAL_DIRECTORY)
  }
  return path.join(parent, "..", LOCAL_DIRECTORY, path.basename(suiteDirectory))
}

/**
 * @param {string} cwd - the repository root.
 * @param {string} suite - a suite's folder name under `benchmarks/`.
 * @returns {string | undefined} the results the checks should read: the local run's when there is one, else the
 *   committed ones, else nothing.
 */
export function getCurrentResults(cwd, suite) {
  for (const directory of [
    path.join(cwd, LOCAL_DIRECTORY, suite),
    path.join(cwd, "benchmarks", suite),
  ]) {
    const file = path.join(directory, "results.json")
    if (existsSync(file)) return file
  }
  return undefined
}

/**
 * @param {string} cwd - the repository root.
 * @returns {string[]} the suites (folder names under `benchmarks/`, and `ROOT_SUITE` when `benchmarks/suite.mjs` or
 *   `benchmarks/results.json` is there) that have results, local or committed. The root suite comes first.
 */
export function getSuiteDirectories(cwd) {
  const root = path.join(cwd, "benchmarks")
  if (!existsSync(root)) return []
  const hasRoot = ["suite.mjs", "results.json"].some((file) => existsSync(path.join(root, file)))
  // Stryker disable next-line MethodExpression: readdir order is platform-defined; sorting only makes the output stable, which a filesystem that already lists alphabetically cannot show.
  const named = readdirSync(root).sort()
  if (hasRoot) named.unshift(ROOT_SUITE)
  return named.filter((name) => getCurrentResults(cwd, name) !== undefined)
}
