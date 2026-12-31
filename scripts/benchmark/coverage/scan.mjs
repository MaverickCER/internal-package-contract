// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What `BenchmarkCoverage` reads from a repository: the public functions, and what each suite covers.
//
// The functions come from the API the branch ships. Each target under `.repo-contract/api-contract/`, at any depth
// (`index/`, `adapters/express/`), is read from `current.api.json`, plus `current.d.ts` where it exists. ApiContract
// writes both on every run, and the `BenchmarkCoverage` check runs after it. A target with no `current.api.json` is
// read from its committed `baseline.api.json` and `baseline.d.ts`. The baseline alone would be wrong on a branch: it
// moves only with a release, so a function added since would read as stale. What each benchmark covers comes from
// the suite's own declaration: `suite.mjs` is loaded in a child process and its `covers` and `notBenchmarked` read,
// the same fields the results copy when they are measured. Committed results lag a suite edited since, so they are
// read (`analysis.coverage`, local or committed) only for a suite folder that has results and no `suite.mjs`. A
// `suite.mjs` that cannot be loaded, such as one `defineSuite` refuses, is an `unloadable` finding in every state:
// its results are never read in its place. Nothing is built or measured.
//
// `no-api`: no target, so no public functions; only unloadable suites are findings. `no-coverage`: a suite's results
// predate `analysis.coverage` and must be re-rendered with `--render`; only unloadable suites are findings.
// `checked`: the findings are what the check reports.

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  getCurrentResults,
  getSuiteDirectories,
  getSuiteFile,
  ROOT_SUITE,
} from "../results-location.mjs"
import { getCoverageFindings } from "./findings.mjs"
import { getSignaturesOfTargets } from "./signatures.mjs"

/** Where ApiContract keeps each target's API: the committed baseline and the current extraction. */
export const API_CONTRACT_DIR = ".repo-contract/api-contract"

/** The file stems a target's API is read from, in order of preference: the branch's own API, then the release's. */
const SOURCES = ["current", "baseline"]

/**
 * @param {string} dir - a directory.
 * @returns {string[]} the directory and every directory below it, depth first in name order. A symbolic link is not
 *   followed, so a link back up the tree cannot loop.
 */
function getDirectoriesUnder(dir) {
  // Stryker disable next-line MethodExpression: readdir order is platform-defined; sorting only makes the order stable, which a filesystem that already lists alphabetically cannot show.
  const children = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  return [dir, ...children.flatMap((name) => getDirectoriesUnder(path.join(dir, name)))]
}

/**
 * @param {string} cwd - the repository root.
 * @returns {{ targets: { model: object, declaration?: string }[] }} every target's parsed API model, with the text
 *   of its rolled-up declarations where it has them. Each target is read from `current.*` when it has a
 *   `current.api.json`, else from `baseline.*`.
 */
export function readApi(cwd) {
  const root = path.join(cwd, API_CONTRACT_DIR)
  const targets = []
  if (!existsSync(root)) return { targets }
  for (const dir of getDirectoriesUnder(root)) {
    const source = SOURCES.find((stem) => existsSync(path.join(dir, `${stem}.api.json`)))
    if (source === undefined) continue
    const model = JSON.parse(readFileSync(path.join(dir, `${source}.api.json`)).toString())
    const rollup = path.join(dir, `${source}.d.ts`)
    targets.push(
      existsSync(rollup) ? { model, declaration: readFileSync(rollup).toString() } : { model },
    )
  }
  return { targets }
}

/**
 * Prints a suite's declared coverage, the shape `analysis.coverage` has. Its arguments are the suite's URL, the URL of
 * the repository's `package.json` and the package's name. A suite imports the package by name, which resolves through
 * the suite's own install in CI; without one, Node would find whatever copy sits in the root's \`node_modules\`. So the
 * package's own name resolves from the repository root, where Node's self-reference reaches the working tree's build.
 */
/** Starts the declaration's line, so whatever a suite or its package prints while it loads is not mistaken for it. */
export const DECLARATION_MARK = "@@ipc-benchmark-coverage@@"

/** How long a suite may take to load before the scan stops it: loading only reads a declaration. */
export const DECLARATION_TIMEOUT_MS = 30_000

const DECLARATION_SCRIPT = `import { registerHooks } from "node:module"
const [suiteUrl, rootUrl, name] = process.argv.slice(1)
if (name !== "") {
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === name || specifier.startsWith(name + "/")
        ? next(specifier, { ...context, parentURL: rootUrl })
        : next(specifier, context),
  })
}
const suite = (await import(suiteUrl)).default
const functions = Array.isArray(suite?.functions) ? suite.functions : []
process.stdout.write("\\n${DECLARATION_MARK}" + JSON.stringify({
  benchmarks: functions.filter((fn) => fn.covers !== undefined).map((fn) => ({ id: fn.id, covers: fn.covers })),
  notBenchmarked: suite?.notBenchmarked ?? {},
}))`

/**
 * @param {string} cwd - the repository root.
 * @returns {string[]} the suites with a `suite.mjs` and no results yet: the root suite first, then the rest in name order.
 */
export function getUnmeasuredSuites(cwd) {
  const root = path.join(cwd, "benchmarks")
  if (!existsSync(root)) return []
  // Stryker disable next-line MethodExpression: readdir order is platform-defined; sorting only makes the output stable.
  return [ROOT_SUITE, ...readdirSync(root).sort()]
    .filter((name) => existsSync(path.join(root, name, "suite.mjs")))
    .filter((name) => getCurrentResults(cwd, name) === undefined)
}

/**
 * @param {string} text - a `package.json`'s text.
 * @returns {string} its `name`, or `""` when it has none or is not JSON.
 */
export function getPackageName(text) {
  try {
    // `null` and other JSON with no `name` property throw here or read undefined: either answers "".
    const name = JSON.parse(text).name
    return typeof name === "string" ? name : ""
  } catch {
    return ""
  }
}

/**
 * @param {string} cwd - the repository root.
 * @param {string} suite - the suite's folder under `benchmarks/`.
 * @param {number} [timeoutMs] - how long loading may take; {@link DECLARATION_TIMEOUT_MS} by default.
 * @returns {{ coverage: { benchmarks?: object[], notBenchmarked?: object } } | { error: string }} what the suite
 *   declares, or why it could not be loaded.
 */
export function getDeclaredCoverage(cwd, suite, timeoutMs = DECLARATION_TIMEOUT_MS) {
  const file = path.join(cwd, "benchmarks", suite, "suite.mjs")
  const manifest = path.join(cwd, "package.json")
  // Stryker disable next-line StringLiteral: equivalent: with no package.json the name only scopes a resolve hook that no import can reach
  const name = existsSync(manifest) ? getPackageName(readFileSync(manifest).toString()) : ""
  const run = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      DECLARATION_SCRIPT,
      pathToFileURL(file).href,
      pathToFileURL(manifest).href,
      name,
    ],
    { cwd, encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL" },
  )
  if (/** @type {NodeJS.ErrnoException | undefined} */ (run.error)?.code === "ETIMEDOUT") {
    return {
      error: `it did not finish loading within ${String(timeoutMs / 1000)} s. A suite's top level only declares its benchmarks: move any work it starts, such as a server or a timer, into a benchmark`,
    }
  }
  if (run.status !== 0) {
    // With `encoding` set, stderr is a string; split always gives at least one line, "" for no output.
    // Node.js ends the lines of an uncaught error with \r\n on Windows, and a \r\n in its message with \r\r\n.
    const lines = run.stderr
      .trim()
      .split("\n")
      .map((line) => line.trimEnd())
    const first = lines.findIndex((line) => /^\w*Error\b/u.test(line))
    if (first === -1) return { error: lines.at(-1) || "it exited without output" }
    // An error whose message runs over several lines, such as SuiteDefinitionError's list of problems, keeps them.
    const end = lines.findIndex((line, index) => index > first && !line.startsWith("- "))
    return { error: lines.slice(first, end === -1 ? undefined : end).join(" ") }
  }
  const at = run.stdout.lastIndexOf(DECLARATION_MARK)
  if (at === -1)
    return {
      error:
        "it exited before its declaration was read. A suite.mjs exports its suite as default and never calls process.exit",
    }
  return { coverage: JSON.parse(run.stdout.slice(at + DECLARATION_MARK.length)) }
}

/**
 * @param {string} cwd - the repository root.
 * @returns {{ state: "no-api" | "no-coverage" | "checked", suites: string[], functions: number, findings: object[], stale: string[] }}
 *   `no-api` when the package has no API target (nothing public to cover); `no-coverage` lists the suites whose
 *   committed results predate `analysis.coverage` (they must be re-rendered); otherwise the findings. In every state
 *   the findings hold each suite.mjs that could not be loaded.
 */
export function scanCoverage(cwd) {
  const { targets } = readApi(cwd)
  const measured = getSuiteDirectories(cwd)
  const unmeasured = getUnmeasuredSuites(cwd)
  // Stryker disable next-line MethodExpression: the order only makes the output stable.
  const suites = [...new Set([...measured, ...unmeasured])].sort()
  // Every suite.mjs is loaded first, whatever the state: a suite that cannot be loaded fails the check even in a
  // package with no API, and even when committed results could stand in for it.
  const declared = new Map()
  const unloadable = []
  for (const suite of suites) {
    // Stryker disable next-line StringLiteral: equivalent: a folder with no suite.mjs fails to load and is reported the same way; the test only saves a process
    if (!existsSync(path.join(cwd, "benchmarks", suite, "suite.mjs"))) continue
    const loaded = getDeclaredCoverage(cwd, suite)
    if (!("error" in loaded)) {
      declared.set(suite, loaded.coverage)
      continue
    }
    unloadable.push({
      kind: "unloadable",
      function: suite,
      message: measured.includes(suite)
        ? `The suite \`${getSuiteFile(suite, "suite.mjs")}\` could not be loaded, so what it covers is unknown; its committed results are not read in its place: ${loaded.error}`
        : `The suite \`${getSuiteFile(suite, "suite.mjs")}\` has no results yet and could not be loaded to read what it covers: ${loaded.error}`,
    })
  }
  if (targets.length === 0)
    return { state: "no-api", suites, functions: 0, findings: unloadable, stale: [] }
  const signatures = getSignaturesOfTargets(targets)
  const benchmarks = []
  const notBenchmarked = {}
  const stale = []
  const take = (suite, coverage) => {
    for (const entry of coverage.benchmarks ?? []) {
      benchmarks.push({ suite, benchmark: entry.id, covers: entry.covers })
    }
    Object.assign(notBenchmarked, coverage.notBenchmarked ?? {})
  }
  for (const suite of suites) {
    // The declaration is what the branch covers; results copy it only when they were measured, so committed
    // results lag a suite edited since. Only a folder with results and no suite.mjs is read from its results.
    if (declared.has(suite)) {
      take(suite, declared.get(suite))
      continue
    }
    if (unloadable.some((finding) => finding.function === suite)) continue
    const results = JSON.parse(readFileSync(getCurrentResults(cwd, suite)).toString())
    const coverage = results?.analysis?.coverage
    if (coverage === undefined) stale.push(suite)
    else take(suite, coverage)
  }
  const multi = [...signatures.values()].filter((signature) => signature.multiInput).length
  return {
    state: stale.length > 0 ? "no-coverage" : "checked",
    suites,
    functions: multi,
    findings:
      stale.length > 0
        ? unloadable
        : [...unloadable, ...getCoverageFindings(signatures, benchmarks, notBenchmarked)],
    stale,
  }
}
