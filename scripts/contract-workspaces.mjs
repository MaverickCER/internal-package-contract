// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `--workspaces` and `--workspace <name>`: the contract in a repository that holds several packages.
//
//   --workspace <name>   run one workspace package, by its name or its folder, with that folder as the working
//                        directory. The checks about the repository (REPOSITORY_CHECKS) are left to the root run.
//   --workspaces         run the root's repository checks once, then every workspace package in turn, and write one
//                        merged report at the root: reports/contract/workspaces.json, also embedded as `workspaces`
//                        in reports/contract/report.json. The run passes when the root and every package it ran passed.
//
// Neither is the default at a workspace root: a bare run is the root package's own contract, as before. Each
// package runs as its own `internal-package-contract` process with the package folder as its working directory,
// so everything per package (the API and surface baselines and the exceptions in its `.repo-contract/`, adoption
// mode, the Tests command, the package's own reports/contract/) is read and written in the package.
//
// `--scope affected` (or `auto`, when the environment makes it affected) runs only the packages the changed files can
// affect: the package that holds each file and every package that depends on one of those. A changed file outside
// every package (a root file), or git unable to say what changed, runs them all.

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { parseScopeArgs, resolveScope } from "repo-contract/affected"
import { getChangedFiles } from "./changed.mjs"
import { selectChecks } from "./contract-args.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"
import {
  getAffectedWorkspaces,
  discoverWorkspaces,
  findWorkspace,
  REPOSITORY_CHECKS,
} from "./workspaces.mjs"

/** Where the merged report is written, relative to the root. */
export const WORKSPACES_REPORT = path.posix.join("reports", "contract", "workspaces.json")

/** Options that take a value, which a package's run gets again in its own form. */
const VALUE_FLAGS = ["--checks", "--only", "--skip", "--workspace"]

/**
 * @param {string} message
 * @returns {Error} a usage error: told in one line, without a stack.
 */
const getUsage = (message) => Object.assign(new Error(message), { usage: true })

/**
 * @param {readonly string[]} argv
 * @returns {{ mode: "all" } | { mode: "one", name: string } | undefined} what the arguments ask for, or `undefined` for a plain run.
 * @throws {Error} when both flags are given, or `--workspace` has no name.
 */
export function getWorkspaceRequest(argv) {
  const all = argv.includes("--workspaces")
  const inline = argv.find((arg) => arg.startsWith("--workspace="))
  const at = argv.indexOf("--workspace")
  const one = inline !== undefined || at !== -1
  if (all && one) {
    throw getUsage("--workspaces and --workspace contradict each other. Give one of them.")
  }
  if (all) return { mode: "all" }
  if (!one) return undefined
  const name = inline === undefined ? (argv[at + 1] ?? "") : inline.slice("--workspace=".length)
  if (name === "" || name.startsWith("--")) {
    throw getUsage(
      "--workspace needs a package name or folder. Name one, such as --workspace core.",
    )
  }
  return { mode: "one", name }
}

/**
 * @param {readonly string[]} argv - the arguments of the whole run.
 * @param {readonly string[]} ids - the checks the child runs.
 * @returns {string[]} the arguments of one child process: the run's own flags, no workspace flags, no `--json`, and exactly these checks.
 */
export function getChildArguments(argv, ids) {
  const kept = argv.filter(
    (arg, index) =>
      !["--workspaces", "--json", ...VALUE_FLAGS].includes(arg) &&
      !VALUE_FLAGS.includes(argv[index - 1]) &&
      !VALUE_FLAGS.some((flag) => arg.startsWith(`${flag}=`)),
  )
  return [...kept, "--checks", ids.join(",")]
}

/**
 * Starts one contract run as its own process.
 * @param {object} input
 * @param {string} input.cwd - the folder to run in.
 * @param {readonly string[]} input.args - the arguments after the executable.
 * @param {NodeJS.ProcessEnv} input.env - the environment the process gets.
 * @param {boolean} input.json - whether stdout is reserved for the merged JSON document.
 * @param {string} input.executable - the `bin/contract.mjs` to run.
 * @returns {number} the exit code; 1 when the process did not end normally.
 */
export function spawnContract({ cwd, args, env, json, executable }) {
  const result = spawnSync(process.execPath, [executable, ...args], {
    cwd,
    env,
    stdio: ["inherit", json ? 2 : "inherit", "inherit"],
  })
  return result.status ?? 1
}

/**
 * @param {string} root
 * @param {string} dir - a package folder relative to the root, or "" for the root.
 * @returns {string | undefined} the package's report path relative to the root, when the run wrote one.
 */
function reportOf(root, dir) {
  const relative = path.posix.join(dir, "reports", "contract", "report.json")
  return existsSync(path.join(root, relative)) ? relative : undefined
}

/**
 * Decides which packages a run covers.
 * @param {object} input
 * @param {readonly string[]} input.argv
 * @param {NodeJS.ProcessEnv} input.env
 * @param {string} input.root
 * @param {ReturnType<typeof discoverWorkspaces>} input.workspaces
 * @param {(root: string) => string[] | undefined} input.changed
 * @returns {{ run: ReturnType<typeof discoverWorkspaces>, skipped: ReturnType<typeof discoverWorkspaces>, why: string }}
 */
function selectPackages({ argv, env, root, workspaces, changed }) {
  const parsed = parseScopeArgs(argv)
  if (!parsed.ok) throw getUsage(parsed.error)
  const getEverything = (why) => ({ run: workspaces, skipped: [], why })
  if (parsed.scope === undefined && !env["REPO_CONTRACT_SCOPE"]) return getEverything("full scope")
  if (resolveScope({ requested: parsed.scope, env }).scope === "full")
    return getEverything("full scope")
  const files = changed(root)
  if (files === undefined) return getEverything("git could not say what changed")
  const { packages, outside } = getAffectedWorkspaces(files, workspaces)
  if (outside.length > 0) {
    return getEverything(`${outside[0]} belongs to no package, so every package runs`)
  }
  return {
    run: packages,
    skipped: workspaces.filter((w) => !packages.includes(w)),
    why: "affected scope",
  }
}

/**
 * Runs the contract for `--workspace` or `--workspaces`.
 * @param {object} input
 * @param {string} input.root - the repository root, the working directory of the command.
 * @param {readonly string[]} input.argv - the arguments after the executable.
 * @param {NodeJS.ProcessEnv} input.env
 * @param {readonly string[]} input.available - every check id the contract declares.
 * @param {{ write: (text: string) => unknown }} input.out
 * @param {(input: { cwd: string, args: readonly string[], env: NodeJS.ProcessEnv, json: boolean }) => number} input.spawn - runs one contract process and returns its exit code; a test seam.
 * @param {(root: string) => string[] | undefined} [input.changed] - the changed files, for an affected scope; a test seam.
 * @returns {{ passed: boolean }}
 * @throws {Error} with `usage: true` when the request cannot be carried out.
 */
export function runWorkspaces({
  root,
  argv,
  env,
  available,
  out,
  spawn,
  changed = getChangedFiles,
}) {
  const request = getWorkspaceRequest(argv)
  if (request === undefined) throw getUsage("Give --workspaces or --workspace <name>.")
  const workspaces = discoverWorkspaces(root)
  if (workspaces.length === 0) {
    throw getUsage(
      'This directory declares no workspace packages. Add "workspaces": ["packages/*"] to package.json, or a `packages:` list to pnpm-workspace.yaml, or run without --workspace and --workspaces.',
    )
  }
  const json = argv.includes("--json")
  const human = json ? { write: () => undefined } : out
  const selected = selectChecks(argv, available) ?? available
  const packageChecks = selected.filter((id) => !REPOSITORY_CHECKS.includes(id))
  const repositoryChecks = selected.filter((id) => REPOSITORY_CHECKS.includes(id))

  if (request.mode === "one") {
    const workspace = findWorkspace(workspaces, request.name)
    if (packageChecks.length === 0) {
      throw getUsage(
        `--workspace runs a package's own checks, and ${selected.join(", ")} ${selected.length === 1 ? "is a repository check that runs" : "are repository checks that run"} once at the root. Run ${selected.length === 1 ? "it" : "them"} without --workspace.`,
      )
    }
    human.write(`[contract] workspace ${workspace.name} (${workspace.dir})\n`)
    const code = spawn({
      cwd: workspace.path,
      args: getChildArguments(argv, packageChecks),
      env,
      json,
    })
    process.exitCode = code === 0 ? 0 : 1
    return { passed: code === 0 }
  }

  const { run, skipped, why } = selectPackages({ argv, env, root, workspaces, changed })
  /** @type {{ ran: boolean, passed: boolean, report?: string } | undefined} */
  let rootResult
  if (repositoryChecks.length > 0) {
    human.write(`[contract] repository checks at the root: ${repositoryChecks.join(", ")}\n`)
    const code = spawn({ cwd: root, args: getChildArguments(argv, repositoryChecks), env, json })
    rootResult = { ran: true, passed: code === 0, report: reportOf(root, "") }
  }
  /** @type {object[]} */
  const entries = []
  for (const workspace of run) {
    if (packageChecks.length === 0) break
    human.write(`\n[contract] workspace ${workspace.name} (${workspace.dir})\n`)
    const code = spawn({
      cwd: workspace.path,
      args: getChildArguments(argv, packageChecks),
      env,
      json,
    })
    entries.push({
      name: workspace.name,
      dir: workspace.dir,
      ran: true,
      passed: code === 0,
      exitCode: code,
      report: reportOf(root, workspace.dir) ?? null,
    })
  }
  for (const workspace of skipped) {
    entries.push({
      name: workspace.name,
      dir: workspace.dir,
      ran: false,
      passed: true,
      exitCode: null,
      report: null,
      reason: "no changed file affects it",
    })
  }
  // The report lists the packages in the order the root declares them, whether each ran or was skipped.
  const order = workspaces.map((workspace) => workspace.name)
  entries.sort(
    (a, b) =>
      order.indexOf(/** @type {any} */ (a).name) - order.indexOf(/** @type {any} */ (b).name),
  )
  const passed =
    (rootResult?.passed ?? true) &&
    entries.every((entry) => /** @type {any} */ (entry).passed === true)
  const merged = {
    schemaVersion: 1,
    passed,
    scope: why,
    root: rootResult ?? { ran: false, passed: true },
    workspaces: entries,
  }
  writeMerged(root, merged)

  process.exitCode = passed ? 0 : 1
  if (json) {
    out.write(`${JSON.stringify(merged, null, 2)}\n`)
    return { passed }
  }
  out.write("\nWorkspaces\n\n")
  for (const entry of /** @type {any[]} */ (entries)) {
    const label = entry.ran ? (entry.passed ? "PASS" : "FAIL") : "SKIPPED"
    out.write(
      `[${label}] ${entry.name} (${entry.dir})${entry.report === null ? "" : ` ${entry.report}`}\n`,
    )
  }
  if (rootResult !== undefined) {
    out.write(`[${rootResult.passed ? "PASS" : "FAIL"}] repository checks at the root\n`)
  }
  out.write(`Report: ${WORKSPACES_REPORT}\n\n${passed ? "PASS" : "FAIL"}\n`)
  return { passed }
}

/**
 * Writes the merged report, and adds it to the root's own report when the root ran.
 * @param {string} root
 * @param {{ passed: boolean, workspaces: object[] }} merged
 */
function writeMerged(root, merged) {
  const dir = path.join(root, "reports", "contract")
  mkdirSync(dir, { recursive: true })
  writeFileAtomic(path.join(dir, "workspaces.json"), `${JSON.stringify(merged, null, 2)}\n`)
  const reportFile = path.join(dir, "report.json")
  if (!existsSync(reportFile)) return
  const report = JSON.parse(readFileSync(reportFile).toString())
  const rootPassed = report.passed === true
  writeFileAtomic(
    reportFile,
    `${JSON.stringify({ ...report, passed: rootPassed && merged.passed, workspaces: merged.workspaces }, null, 2)}\n`,
  )
}
