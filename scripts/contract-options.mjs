// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The options of a contract run that are not about which checks run: how it reports.
//
//   --json            print the report as JSON on stdout and nothing else (for an editor or a script)
//   --changed         run only the checks the changed files can affect (see scripts/changed.mjs)
//   --format <name>   print the report as json, sarif or junit on stdout and nothing else (--json is --format json)
//   --logs <mode>     write a log file per check: all, failing or off
//
// The log mode can also be set once for a package, in package.json under "internal-package-contract" as
// `{ "logs": "all" }`, or per run with IPC_LOGS. A flag wins over the environment, which wins over the package.
// A mode that is none of the three is refused, naming where it was set. So is a key of that block the standard
// does not read (OPTION_KEYS), and so is a `ci` block naming a test service contract.yml does not offer (CI_SERVICES),
// so the mistake fails here, before the pull request's CI.

import { readFileSync } from "node:fs"
import path from "node:path"
import { FORMATS } from "./contract-formats.mjs"

export const LOG_MODES = ["all", "failing", "off"]

/** Every key the standard reads from package.json "internal-package-contract". Any other key is refused. */
export const OPTION_KEYS = [
  "ambientCapabilities",
  "apiContract",
  "apiTargets",
  "badges",
  "checks",
  "ci",
  "ciJobs",
  "copies",
  "ecosystem",
  "githubActions",
  "logs",
  "naming",
  "nodeFloor",
  "surfaceRenderers",
]
/** The test services the scaffolded contract.yml can start, read from `{ "ci": { "services": [...] } }`. */
export const CI_SERVICES = ["postgres16", "mongodb8"]
/** What is written when nothing says otherwise: the logs worth opening, not one per passing check. */
export const DEFAULT_LOGS = "failing"

/**
 * @param {readonly string[]} argv
 * @param {string} name - the flag, without dashes.
 * @returns {string | undefined} its value in `--name value` or `--name=value` form, or undefined when absent.
 */
function getFlagValue(argv, name) {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`))
  if (inline !== undefined) return inline.slice(name.length + 3)
  const index = argv.indexOf(`--${name}`)
  return index === -1 ? undefined : (argv[index + 1] ?? "")
}

/**
 * @param {string} cwd
 * @returns {string | undefined} the log mode the package's own package.json asks for.
 */
function getConfiguredLogs(cwd) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  } catch {
    // Missing or not JSON: the package asks for nothing.
  }
  const options = manifest?.["internal-package-contract"]
  if (options === undefined) return undefined
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw Object.assign(
      new Error(
        'package.json "internal-package-contract" must be an object of options. Make it one, such as { "logs": "failing" }.',
      ),
      { usage: true },
    )
  }
  // A misspelt key would otherwise be read as no setting at all, and the run would go on without it.
  const unknown = Object.keys(options).filter((key) => !OPTION_KEYS.includes(key))
  if (unknown.length > 0) {
    throw Object.assign(
      new Error(
        `package.json "internal-package-contract" has a key the standard does not read: ${unknown.map((key) => JSON.stringify(key)).join(", ")}. Fix its name or remove it; the keys are ${OPTION_KEYS.join(", ")}.`,
      ),
      { usage: true },
    )
  }
  checkCi(options.ci)
  return options.logs
}

/**
 * @param {unknown} ci - the block's `ci` value.
 * @throws {Error} when it is not `{ "services"?: [...], "codeScanning"?: boolean }` with names from CI_SERVICES.
 */
function checkCi(ci) {
  if (ci === undefined) return
  const isBlock = ci !== null && typeof ci === "object" && !Array.isArray(ci)
  const services = isBlock ? (ci.services ?? []) : undefined
  const unknown = Array.isArray(services)
    ? services.filter((name) => !CI_SERVICES.includes(name))
    : []
  const wellFormed =
    isBlock &&
    Object.keys(ci).every((key) => key === "services" || key === "codeScanning") &&
    Array.isArray(services) &&
    (ci.codeScanning === undefined || typeof ci.codeScanning === "boolean")
  if (wellFormed && unknown.length === 0) return
  const not =
    unknown.length > 0 ? `, not ${unknown.map((name) => JSON.stringify(name)).join(", ")}` : ""
  throw Object.assign(
    new Error(
      `package.json "internal-package-contract"."ci" must be { "services": [...], "codeScanning": true or false } with services contract.yml offers (${CI_SERVICES.join(", ")})${not}. Fix it, such as { "services": ["postgres16"], "codeScanning": true }.`,
    ),
    { usage: true },
  )
}

/**
 * @param {readonly string[]} argv
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd
 * @returns {{ json: boolean, changed: boolean, logs: "all" | "failing" | "off" }}
 * @throws {Error} when the log mode, from wherever it came, is not one of the three.
 */
export function parseRunOptions(argv, env, cwd) {
  const fromFlag = getFlagValue(argv, "logs")
  const requested =
    fromFlag ?? (env["IPC_LOGS"] || undefined) ?? getConfiguredLogs(cwd) ?? DEFAULT_LOGS
  if (!LOG_MODES.includes(requested)) {
    throw Object.assign(
      new Error(
        `The log mode must be one of ${LOG_MODES.join(", ")}, not "${String(requested)}" (set by ${fromFlag !== undefined ? "--logs" : env["IPC_LOGS"] ? "IPC_LOGS" : "package.json"}). Set it to one of those.`,
      ),
      { usage: true },
    )
  }
  return {
    json: argv.includes("--json"),
    changed: argv.includes("--changed"),
    logs: /** @type {"all" | "failing" | "off"} */ (requested),
  }
}

/**
 * @param {readonly string[]} argv
 * @returns {"json" | "sarif" | "junit" | undefined} the format to print instead of the console report, or undefined to print the console report.
 * @throws {Error} when `--format` names no format, an unknown one, or contradicts `--json`.
 */
export function parseFormat(argv) {
  const named = getFlagValue(argv, "format")
  if (named === undefined) return argv.includes("--json") ? "json" : undefined
  if (!FORMATS.includes(named)) {
    throw Object.assign(
      new Error(`--format must be one of ${FORMATS.join(", ")}, not "${named}". Name one of them.`),
      { usage: true },
    )
  }
  if (argv.includes("--json") && named !== "json") {
    throw Object.assign(
      new Error(
        `--json and --format ${named} ask for different output. Give --format ${named} alone, or --json alone.`,
      ),
      { usage: true },
    )
  }
  return /** @type {"json" | "sarif" | "junit"} */ (named)
}
