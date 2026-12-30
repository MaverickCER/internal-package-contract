// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract init`: one command to start using this standard.
//
//   in an existing package:   init [--tag vX.Y.Z | --spec <spec>] [--owner <owner>] [--github] [--docs] [--strict] [--dry-run [--json]]
//   in an empty directory:    init --name <package> [--owner <owner>] [--description <text>] [--spec <spec>] [--github] [--dry-run]
//
// A directory with a package.json is adopted, or has its setup finished if it already is
// (scripts/init/existing.mjs); `--name` and `--description` are refused there. An empty directory needs
// `--name`. A new package is started as a git repository and scaffolded, then installed. It is scaffolded again,
// because the workflows that pin a commit need the lockfile to name one. It then gets its API map and
// environment document, and ends with `doctor`. The first step that fails stops the run. Branch protection is
// applied only with `--github`.

import { PACKAGE_NAME } from "../package-name.mjs"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { runCommand } from "../upgrade/run.mjs"
import { discoverWorkspaces } from "../workspaces.mjs"
import { run as initExisting } from "./existing.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"
import { detectPackageManager } from "./package-manager.mjs"
import { getNextSteps, planNew, renderPlan } from "./plan.mjs"

const USAGE =
  "Usage: internal-package-contract init [--name <package>] [--owner <owner>] [--description <text>] [--tag vX.Y.Z | --spec <dependency spec>] [--github] [--docs] [--strict] [--root] [--dry-run [--json]]\n"

/**
 * @param {readonly string[]} argv
 * @returns {{ name?: string, owner?: string, description?: string, tag?: string, spec?: string, dryRun: boolean, json: boolean, github: boolean, docs: boolean, strict: boolean, errors: string[] }}
 */
function parseArgs(argv) {
  /** @type {{ name?: string, owner?: string, description?: string, tag?: string, spec?: string, dryRun: boolean, json: boolean, github: boolean, docs: boolean, strict: boolean, errors: string[] }} */
  const args = { dryRun: false, json: false, github: false, docs: false, strict: false, errors: [] }
  const items = argv[Symbol.iterator]()
  for (const arg of items) {
    if (arg === "--dry-run") args.dryRun = true
    else if (arg === "--json") args.json = true
    else if (arg === "--github") args.github = true
    else if (arg === "--docs") args.docs = true
    else if (arg === "--strict") args.strict = true
    else if (["--name", "--owner", "--description", "--tag", "--spec"].includes(arg)) {
      const value = items.next().value
      if (value === undefined || value === "") args.errors.push(`${arg} needs a value.`)
      else args[arg.slice(2)] = value
    } else args.errors.push(`unknown argument: ${arg}`)
  }
  if (args.json && !args.dryRun) {
    args.errors.push("--json lists the plan of a dry run. Add --dry-run, or remove --json.")
  }
  return args
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv
 * @param {string} options.cwd
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{
 *   packageRoot: string,
 *   spawn?: (command: string, args: string[], cwd: string) => number | null,
 *   capture?: (command: string, args: string[], cwd: string) => { status: number, stdout: string },
 * }} options.hooks
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks }) {
  // `--root` says the workspace root is to be brought under the standard as the one package it is.
  const root = argv.includes("--root")
  const args = parseArgs(argv.filter((arg) => arg !== "--root"))
  if (args.errors.length > 0) {
    io.writeError(`[init] ${args.errors.join(" ")}\n${USAGE}`)
    return 2
  }
  if (existsSync(path.join(cwd, "package.json"))) {
    if (args.name !== undefined || args.description !== undefined) {
      io.writeError(
        "[init] this directory already has a package.json, so it is brought under the standard as it is; --name and --description are only for a new package.\n",
      )
      return 2
    }
    let workspaces
    try {
      workspaces = root ? [] : discoverWorkspaces(cwd)
    } catch (error) {
      io.writeError(`[init] ${error instanceof Error ? error.message : String(error)}\n`)
      return 1
    }
    if (workspaces.length > 0) {
      io.writeError(
        `[init] this directory is a workspace root with ${String(workspaces.length)} package${workspaces.length === 1 ? "" : "s"}: ${workspaces.map((w) => w.dir).join(", ")}.\nRun \`internal-package-contract init\` inside each package folder, commit between them, then run \`internal-package-contract --workspaces\` here to check them all. To bring the root itself under the standard as a package, run \`internal-package-contract init --root\`.\n`,
      )
      return 1
    }
    return initExisting({
      argv: [
        ...(args.tag ? ["--tag", args.tag] : []),
        ...(args.spec ? ["--spec", args.spec] : []),
        ...(args.owner ? ["--owner", args.owner] : []),
        ...(args.github ? ["--github"] : []),
        ...(args.docs ? ["--docs"] : []),
        ...(args.strict ? ["--strict"] : []),
        ...(args.dryRun ? ["--dry-run"] : []),
        ...(args.json ? ["--json"] : []),
      ],
      cwd,
      io,
      hooks,
    })
  }
  if (args.name === undefined) {
    io.writeError(
      "[init] there is no package.json here, so say what to start: `init --name <package>` makes a new package in this directory.\n",
    )
    return 2
  }
  const manager = detectPackageManager(cwd)
  if (!manager.ok) {
    io.writeError(`[init] ${manager.message}\n`)
    return 1
  }
  if (args.dryRun) {
    const planned = planNew({
      packageRoot: hooks.packageRoot,
      name: args.name,
      manager: manager.manager,
      github: args.github,
      spec: args.spec,
    })
    if (args.json) {
      io.writeOut(
        `${JSON.stringify({ dryRun: true, package: args.name, packageManager: manager.manager, ...planned }, null, 2)}\n`,
      )
      return 0
    }
    io.writeOut(
      `[init] would scaffold ${args.name} here, install, scaffold again with the pin the lockfile names, generate the API map, document the environment and run doctor${args.github ? ", then create the branch ruleset through the GitHub API once origin names a GitHub repository" : ""}. Nothing was changed (dry run).\n`,
    )
    io.writeOut(renderPlan(planned))
    return 0
  }

  const { spawn = runCommand } = hooks
  const init = [
    "--name",
    args.name,
    ...(args.owner ? ["--owner", args.owner] : []),
    ...(args.description ? ["--description", args.description] : []),
    ...(args.github ? [] : ["--no-github"]),
  ]
  const getInstalledBin = (file) => `node_modules/${PACKAGE_NAME}/bin/${file}`
  /** @param {string} label @param {string} command @param {string[]} commandArgs */
  const getCommand = (label, program, commandArgs) => ({
    label,
    run: () => spawn(program, commandArgs, cwd),
  })
  // `--spec` names the dependency outright: a fork, or a local copy of the standard under
  // development. It replaces the release this checkout would otherwise pin.
  const pin = {
    label: `pin ${PACKAGE_NAME} to ${String(args.spec)}`,
    run: () => {
      const file = path.join(cwd, "package.json")
      const manifest = JSON.parse(readFileSync(file).toString())
      manifest.devDependencies = { ...manifest.devDependencies, [PACKAGE_NAME]: args.spec }
      writeFileAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`)
      return 0
    },
  }
  const steps = [
    getCommand("start a git repository", "git", ["init", "-q"]),
    getCommand("scaffold the package", "node", [
      path.join(hooks.packageRoot, "bin", "scaffold.mjs"),
      ...init,
    ]),
    ...(args.spec === undefined ? [] : [pin]),
    getCommand("install", "npm", ["install", "--ignore-scripts"]),
    // The workflows that pin a commit were skipped the first time, because no lockfile named one yet.
    getCommand("scaffold what needed the pin", "node", [getInstalledBin("scaffold.mjs"), ...init]),
    getCommand("generate the API map", "node", [getInstalledBin("contract.mjs"), "generate"]),
    getCommand("document the environment", "node", [getInstalledBin("contract.mjs"), "env"]),
  ]
  // Already a repository (a cloned empty one, for instance): do not start another.
  if (existsSync(path.join(cwd, ".git"))) steps.shift()
  for (const { label, run: stepRun } of steps) {
    io.writeOut(`[init] ${label}\n`)
    if (stepRun() !== 0) {
      io.writeError(
        `[init] stopped: "${label}" failed. Run \`npx ${PACKAGE_NAME} doctor\` first to see whether git, Node and the network are in order, then fix what the step printed and run init again.\n`,
      )
      return 1
    }
  }
  io.writeOut("\n")
  spawn("node", [getInstalledBin("contract.mjs"), "doctor"], cwd)
  io.writeOut(`\n${getNextSteps(manager.manager)}`)
  return 0
}
