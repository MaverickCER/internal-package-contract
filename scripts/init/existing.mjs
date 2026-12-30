// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract init` in a package that already exists: brings it under this standard in one
// command.
//
//   init [--tag vX.Y.Z | --spec <dependency spec>] [--owner <github owner>] [--github] [--docs] [--strict] [--dry-run [--json]]
//
// It adds the pin and the `contract` script, plus the scripts, devDependencies and overrides of the
// template the package lacks. It installs, runs `bin/scaffold.mjs` for the files every package
// carries, and `sync --apply` for the managed files. It enrols the shared documents the package has
// or lacks. It drafts `docs/surface.json` from the exports, generates the API map, documents the
// environment and ends with `doctor`. Unless `--strict` is passed, a package adopting for the first
// time starts in adoption mode (`.repo-contract/adoption.json`). The package manager is read from the lockfile
// (`./package-manager.mjs`), and a manager the template cannot write scripts for is refused before anything is
// written. `--dry-run` lists every file it would write and every setting it would change (`./plan.mjs`), as
// text or, with `--json`, as one JSON document. It ends with three next steps at most.
//
// It is built to be reviewed, not trusted. It refuses to start over uncommitted changes (git is the way back),
// never overwrites a file the package has, and leaves every result uncommitted. A shared document that differs
// from the standard's is left alone and named; `--docs` replaces it. A package that already depends on the
// standard is not refused: the run finishes what is missing and never moves the pin (`upgrade` does that).

import { COMMAND, CONFIG_KEY, PACKAGE_NAME, getStandardDependency } from "../package-name.mjs"
import { sync as spawnSync } from "cross-spawn"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { getRepositoryOwner } from "../repository-owner.mjs"
import { listTemplateFiles, render } from "../init-lib.mjs"
import { getNewAdoption, writeAdoption } from "../adoption/mode.mjs"
import { QUERY_LIMIT_MS, STEP_LIMIT_MS } from "../command-limits.mjs"
import { runCommand } from "../upgrade/run.mjs"
import { COPIES, getDocHeader, getDocVars } from "../managed-files/inspect.mjs"
import { resolveOwnerRepo } from "../github-repo.mjs"
import { createGhClient, describeRulesetDryRun } from "../github/ruleset.mjs"
import { detectPackageManager, getScriptFor } from "./package-manager.mjs"
import { getNextSteps, planExisting, renderPlan, SKIPPED_TEMPLATE } from "./plan.mjs"
import { draftSurface, findApiTable, seedFromTable } from "./surface.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

const USAGE =
  "Usage: internal-package-contract init [--tag vX.Y.Z | --spec <dependency spec>] [--owner <github owner>] [--github] [--docs] [--strict] [--dry-run [--json]]\n"
const SOURCE = "MaverickCER/internal-package-contract"
const TAG = /^v\d+\.\d+\.\d+$/
const REGION =
  "\n## Public API map\n\n<!-- ipc:begin entry-points -->\n<!-- ipc:end entry-points -->\n"

/**
 * @param {readonly string[]} argv
 * @returns {{ tag?: string, spec?: string, owner?: string, dryRun: boolean, json: boolean, github: boolean, docs: boolean, strict: boolean, errors: string[] }}
 */
function parseArgs(argv) {
  /** @type {{ tag?: string, spec?: string, owner?: string, dryRun: boolean, json: boolean, github: boolean, docs: boolean, strict: boolean, errors: string[] }} */
  const args = { dryRun: false, json: false, github: false, docs: false, strict: false, errors: [] }
  const items = argv[Symbol.iterator]()
  for (const arg of items) {
    if (arg === "--dry-run") args.dryRun = true
    else if (arg === "--json") args.json = true
    else if (arg === "--github") args.github = true
    else if (arg === "--docs") args.docs = true
    else if (arg === "--strict") args.strict = true
    else if (arg === "--tag" || arg === "--owner" || arg === "--spec") {
      const value = items.next().value
      if (value === undefined || value.startsWith("--")) args.errors.push(`${arg} needs a value.`)
      else args[arg.slice(2)] = value
    } else args.errors.push(`unknown argument: ${arg}`)
  }
  if (args.tag !== undefined && !TAG.test(args.tag))
    args.errors.push(`${args.tag} is not a release tag such as v0.12.0.`)
  if (args.json && !args.dryRun) {
    args.errors.push("--json lists the plan of a dry run. Add --dry-run, or remove --json.")
  }
  if (args.tag !== undefined && args.spec !== undefined) {
    args.errors.push("--tag and --spec cannot be combined.")
  }
  return args
}

/** @param {string} text @returns {string | number} the indentation a JSON file already uses. */
function getIndentOf(text) {
  const match = /^\{\n([ \t]+)"/.exec(text)
  return match === null ? 2 : match[1].includes("\t") ? "\t" : match[1].length
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string} where - the folder to run in.
 * @param {number} [timeout] - how long it may run, in milliseconds; `QUERY_LIMIT_MS` unless given.
 * @returns {{ status: number, stdout: string }} what the command printed, and 1 when it did not run to the end.
 */
export function captureCommand(command, args, where, timeout = QUERY_LIMIT_MS) {
  const result = spawnSync(command, args, { cwd: where, encoding: "utf8", timeout })
  return { status: result.status ?? 1, stdout: result.stdout ?? "" }
}

/**
 * @param {(command: string, args: string[], cwd: string) => { status: number, stdout: string }} capture
 * @param {string} cwd
 * @returns {string | undefined} the newest release tag of the standard, as git lists them, or `undefined`.
 */
export function getLatestTag(capture, cwd) {
  return capture(
    "git",
    [
      "ls-remote",
      "--tags",
      "--refs",
      "--sort=-v:refname",
      `https://github.com/${SOURCE}.git`,
      "v[0-9]*",
    ],
    cwd,
  )
    .stdout.split("\n")[0]
    .replace(/.*refs\/tags\//, "")
    .trim()
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv
 * @param {string} options.cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{
 *   packageRoot: string,
 *   spawn?: (command: string, args: string[], cwd: string) => number,
 *   capture?: (command: string, args: string[], cwd: string) => { status: number, stdout: string },
 * }} options.hooks - `packageRoot` is where this package's templates are; the others are test seams.
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks }) {
  const spawn = hooks.spawn ?? runCommand
  const capture = hooks.capture ?? captureCommand
  const args = parseArgs(argv)
  if (args.errors.length > 0) {
    io.writeError(`[init] ${args.errors.join(" ")}\n${USAGE}`)
    return 2
  }
  const manifestPath = path.join(cwd, "package.json")
  if (!existsSync(manifestPath)) {
    io.writeError(
      "[init] there is no package.json here. To start a new package use `init --name <package>` in an empty directory.\n",
    )
    return 1
  }
  const manager = detectPackageManager(cwd)
  if (!manager.ok) {
    io.writeError(`[init] ${manager.message}\n`)
    return 1
  }
  const manifestText = readFileSync(manifestPath).toString()
  let manifest
  try {
    manifest = JSON.parse(manifestText)
  } catch {
    io.writeError("[init] package.json is not valid JSON.\n")
    return 1
  }
  if (typeof manifest.name !== "string") {
    io.writeError("[init] package.json has no name.\n")
    return 1
  }
  // A package that already depends on the standard is accepted. Running `init` again finishes the
  // setup: it writes only what is still missing, and never moves the pin (`upgrade` does that).
  const existingSpec = getStandardDependency(manifest)?.spec
  const alreadyAdopted = existingSpec !== undefined

  const remote = capture("git", ["remote", "get-url", "origin"], cwd)
  const fromRemote = getRepositoryOwner(remote.stdout)
  const fromManifest = getRepositoryOwner(manifest.repository)
  const owner = args.owner ?? fromManifest ?? fromRemote
  if (owner === undefined) {
    io.writeError(
      "[init] cannot tell who owns the repository: package.json has no repository and there is no GitHub origin remote. Pass --owner <github owner>.\n",
    )
    return 1
  }
  // `--spec` names the dependency outright: a fork, a mirror, or a local checkout of the standard
  // under development. The release lookup and the pin it gives are then not needed.
  const needsRelease = !alreadyAdopted && args.spec === undefined
  const tag = needsRelease ? (args.tag ?? getLatestTag(capture, cwd)) : undefined
  if (needsRelease && !TAG.test(String(tag))) {
    io.writeError(
      `[init] could not find a release of ${PACKAGE_NAME}. Run \`npx ${PACKAGE_NAME} doctor\` first to see whether git and the network answer, then pass --tag vX.Y.Z.\n`,
    )
    return 1
  }

  const status = capture("git", ["status", "--porcelain"], cwd)
  if (status.status !== 0) {
    io.writeError(
      "[init] git could not list the uncommitted changes here, so init does not know what it would overwrite. Run `npx @maverickcer/internal-package-contract doctor` first, then run `git status` in this folder, fix what it reports (or run `git init`), then run init again.\n",
    )
    return 1
  }
  const dirty = status.stdout.split("\n").filter(Boolean)
  if (dirty.length > 0) {
    io.writeError(
      `[init] commit or stash these first, so the adoption is a diff you can review and undo:\n${dirty.map((line) => `- ${line.slice(3)}`).join("\n")}\n`,
    )
    return 1
  }

  const plan = [
    alreadyAdopted
      ? `keep ${PACKAGE_NAME} where it is (${String(existingSpec)}) and add whatever is missing`
      : `add ${PACKAGE_NAME} (${args.spec ?? tag}) and the "contract" script to package.json${manifest.repository === undefined ? ", and its repository" : ""}`,
    args.github
      ? "install, then scaffold the hygiene files, workflows, hooks and branch protection"
      : "install, then scaffold the hygiene files, workflows and hooks",
    "write the Scorecard workflow, the pin-sync workflow and the Changesets config the package lacks (`init` and `sync`)",
    "add the configs, documents and templates the package lacks, and name any shared document it has that differs",
    "start adoption mode: failing checks report their errors but only promoted ones fail the run (--strict skips this)",
    "draft docs/surface.json from the exports, generate the API map and document the environment (ci/env.schema.ts)",
    "report what is left (`doctor`)",
  ]
  // From the npm registry, at the release `tag` names (vX.Y.Z); `--spec` takes any other form, such as github:.
  const pin = args.spec ?? `^${String(tag).slice(1)}`
  if (args.dryRun) {
    const planned = planExisting({
      cwd,
      packageRoot: hooks.packageRoot,
      manifest,
      alreadyAdopted,
      pin,
      manager: manager.manager,
      flags: { docs: args.docs, strict: args.strict, github: args.github },
    })
    if (args.json) {
      io.writeOut(
        `${JSON.stringify({ dryRun: true, package: manifest.name, owner, packageManager: manager.manager, ...planned }, null, 2)}\n`,
      )
      return 0
    }
    io.writeOut(
      `[init] ${manifest.name}, owned by ${owner}${alreadyAdopted ? "" : `, to ${PACKAGE_NAME} ${args.spec ?? tag}`}:\n${plan.map((step) => `  - ${step}`).join("\n")}\n`,
    )
    io.writeOut(renderPlan(planned))
    // The ruleset is the one change that leaves the machine, so a dry run says what it would send.
    if (args.github) {
      const repo = manifest.name.slice(manifest.name.indexOf("/") + 1)
      // Origin may not exist yet; the repository init is about to record in package.json is then the one meant.
      const resolve = () => resolveOwnerRepo(cwd) ?? { owner, repo }
      io.writeOut(
        `[init] ${describeRulesetDryRun(hooks.github ?? createGhClient(cwd), cwd, resolve)}\n`,
      )
    }
    io.writeOut("[init] dry run: nothing was changed.\n")
    return 0
  }
  io.writeOut(
    `[init] ${manifest.name}, owned by ${owner}${alreadyAdopted ? "" : `, to ${PACKAGE_NAME} ${args.spec ?? tag}`}:\n${plan.map((step) => `  - ${step}`).join("\n")}\n`,
  )

  const name = manifest.name
  const repo = name.slice(name.indexOf("/") + 1)
  manifest.repository ??= { type: "git", url: `git+https://github.com/${owner}/${repo}.git` }
  manifest.scripts = { ...manifest.scripts, contract: COMMAND }
  if (!alreadyAdopted) {
    manifest.devDependencies = {
      ...manifest.devDependencies,
      [PACKAGE_NAME]: pin,
    }
  }
  // The rest of what the standard's tooling needs, added only where the package has nothing of its
  // own. That is the scripts the checks run (build, test, lint, docs) and the tools they use.
  const templateManifest = JSON.parse(
    readFileSync(path.join(hooks.packageRoot, "template", "package", "package.json")).toString(),
  )
  const additions = { scripts: [], devDependencies: [], overrides: [] }
  for (const field of ["scripts", "devDependencies", "overrides"]) {
    for (const [key, value] of Object.entries(templateManifest[field] ?? {})) {
      if (key === PACKAGE_NAME || key in (manifest[field] ?? {})) continue
      // The field is made only when something goes into it, so a package never gets an empty one.
      manifest[field] ??= {}
      manifest[field][key] = getScriptFor(manager.manager, value)
      additions[field].push(key)
    }
  }
  const writeManifest = () =>
    writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, getIndentOf(manifestText))}\n`)
  writeManifest()

  /** @param {string} label @param {string} command @param {string[]} commandArgs @param {boolean} [soft] - a failure is reported but does not stop the run. */
  const getStep = (label, command, commandArgs, soft = false) => {
    io.writeOut(`[init] ${label}\n`)
    const status = spawn(command, commandArgs, cwd)
    const succeeded = status === 0
    if (!succeeded && soft) {
      io.writeOut(`[init] "${label}" did not finish; \`doctor\` at the end says what is left.\n`)
    }
    if (!succeeded && !soft) {
      const why =
        status === null
          ? `did not run to the end: \`${command}\` could not start, or ran past the ${String(STEP_LIMIT_MS / 60_000)}-minute step limit. Run \`npx ${PACKAGE_NAME} doctor\` first, check that \`${command}\` is on PATH and the network answers, then run init again`
          : "failed. Fix what it printed above, then run init again"
      io.writeError(
        `[init] stopped: "${label}" ${why}. Nothing is committed; \`git restore .\` undoes the run (and delete untracked files with \`git clean\`).\n`,
      )
    }
    return succeeded || soft
  }
  // The manifest has the dependency by now, under the name it already used or the one just added.
  const installed = `node_modules/${getStandardDependency(manifest).name}`
  const getBin = (file) => `${installed}/bin/${file}`
  if (!getStep("install", "npm", ["install", "--ignore-scripts"])) return 1
  // Repository settings are changed only when asked for: `--github` lets `init` apply branch protection.
  const initArgs = args.github ? [] : ["--no-github"]
  if (
    !getStep("scaffold the files every package carries", "node", [
      getBin("scaffold.mjs"),
      ...initArgs,
    ])
  )
    return 1
  // A file that cannot be written yet (the pin-sync workflow needs a pinned commit) does not stop the adoption.
  getStep(
    "write the managed files the package lacks",
    "node",
    [getBin("contract.mjs"), "sync", "--apply"],
    true,
  )

  // What `init` leaves to a new package, rendered for this one. The workflows, which carry the pin, are written by `sync`.
  const vars = {
    name,
    repo,
    owner,
    description: manifest.description ?? "",
    year: String(new Date().getFullYear()),
  }
  const written = []
  const templateRoot = path.join(hooks.packageRoot, "template", "package")
  /** @param {string} relative - a file of the template, written only when the package has none. */
  const writeIfAbsent = (relative) => {
    const destination = path.join(cwd, relative)
    if (existsSync(destination)) return
    mkdirSync(path.dirname(destination), { recursive: true })
    writeFileAtomic(
      destination,
      render(readFileSync(path.join(templateRoot, relative)).toString(), vars),
    )
    written.push(relative)
  }
  const enrolled = new Set()
  const differing = []
  for (const copy of COPIES.filter((item) => item.kind === "doc")) {
    const wanted = `${getDocHeader(copy.from)}${render(readFileSync(path.join(hooks.packageRoot, copy.from)).toString(), getDocVars(cwd))}`
    const destination = path.join(cwd, copy.to)
    // The benchmark guides live in benchmarks/, which is the package's own: scaffold writes them, and here a copy
    // the package carries in the standard's text is only enrolled.
    const own = copy.to.startsWith("benchmarks/")
    if (own && !(existsSync(destination) && readFileSync(destination).toString() === wanted))
      continue
    if (!existsSync(destination)) {
      writeFileAtomic(destination, wanted)
      written.push(copy.to)
      enrolled.add(copy.name)
    } else if (readFileSync(destination).toString() === wanted) {
      enrolled.add(copy.name)
    } else if (args.docs) {
      // Asked for: the standard's text replaces the package's own, and git shows exactly what changed.
      writeFileAtomic(destination, wanted)
      written.push(`${copy.to} (replaced with the standard's)`)
      enrolled.add(copy.name)
    } else {
      differing.push(copy)
    }
  }
  const surfacePath = path.join(cwd, "docs", "surface.json")
  const agents = path.join(cwd, "AGENTS.md")
  const markers = ["<!-- ipc:begin entry-points -->", "<!-- ipc:end entry-points -->"]
  let agentsText = existsSync(agents) ? readFileSync(agents).toString() : undefined
  if (!existsSync(surfacePath)) {
    const surface = draftSurface(manifest, (relative) => existsSync(path.join(cwd, relative)))
    // A package that keeps its API map by hand loses none of it. The table seeds the surface, then
    // the generated one replaces it.
    const table = agentsText === undefined ? undefined : findApiTable(agentsText)
    if (table !== undefined && !agentsText.includes(markers[0])) {
      const seeded = seedFromTable(surface, table, name)
      const lines = agentsText.split("\n")
      lines.splice(table.start, table.end - table.start, ...markers)
      agentsText = lines.join("\n")
      writeFileAtomic(agents, agentsText)
      written.push(
        `AGENTS.md (its API table is now generated; ${String(seeded)} row(s) seeded docs/surface.json)`,
      )
    }
    mkdirSync(path.dirname(surfacePath), { recursive: true })
    writeFileAtomic(surfacePath, `${JSON.stringify(surface, null, 2)}\n`)
    written.push("docs/surface.json")
  }
  if (agentsText === undefined) {
    writeIfAbsent("AGENTS.md")
  } else if (!agentsText.includes(markers[0])) {
    writeFileAtomic(agents, `${agentsText.trimEnd()}\n${REGION}`)
    written.push("AGENTS.md (the API map section)")
  }
  // Every file of the standard's template the package lacks (plan.mjs SKIPPED_TEMPLATE says which never are).
  for (const relative of listTemplateFiles(templateRoot)) {
    if (!SKIPPED_TEMPLATE.test(relative)) writeIfAbsent(relative)
  }
  // A shared file the package carries unchanged is enrolled, whether it had it or init wrote it. A
  // file the package changed, or lacks, stays its choice.
  const files = COPIES.filter(
    (copy) =>
      copy.kind === "file" &&
      existsSync(path.join(cwd, copy.to)) &&
      readFileSync(path.join(cwd, copy.to)).toString() ===
        readFileSync(path.join(hooks.packageRoot, copy.from)).toString(),
  ).map((copy) => copy.name)
  const adopted = [...enrolled, ...files]
  if (adopted.length > 0) {
    // What the package already lists stays: running this again must never drop a copy it chose.
    const copies = [...new Set([...(manifest[CONFIG_KEY]?.copies ?? []), ...adopted])].sort()
    manifest[CONFIG_KEY] = { ...manifest[CONFIG_KEY], copies }
    writeManifest()
  }
  if (
    !alreadyAdopted &&
    !args.strict &&
    !existsSync(path.join(cwd, ".repo-contract", "adoption.json"))
  ) {
    writeAdoption(cwd, getNewAdoption())
    written.push(
      ".repo-contract/adoption.json (adoption mode: failures are reported but do not fail the run until you promote the check)",
    )
  }
  io.writeOut(
    `[init] added to package.json: ${["scripts", "devDependencies", "overrides"].map((field) => `${String(additions[field].length)} ${field}`).join(", ")}\n`,
  )
  io.writeOut(`[init] wrote ${written.length === 0 ? "nothing more" : written.join(", ")}\n`)
  for (const copy of differing) {
    io.writeOut(
      `[init] ${copy.to} differs from the standard's, so it was left as it is. \`${COMMAND} sync --add ${copy.name}\` adopts the standard's.\n`,
    )
  }

  // `generate` stops for what only the package's author can write (the `ecosystem` summary, an author's name). A
  // package adopting the standard has neither yet, so init goes on, and `doctor` lists what to add.
  getStep("generate the API map", "node", [getBin("contract.mjs"), "generate"], true)
  // Nothing about the environment is required, so documenting it never stops the adoption.
  getStep("document the environment", "node", [getBin("contract.mjs"), "env"], true)
  // A package that already has a landing page gets it regenerated, so it matches the standard's shared assets.
  if (existsSync(path.join(cwd, "docs", "site.json"))) {
    getStep("regenerate the landing page", "node", [getBin("contract.mjs"), "site"], true)
  }
  io.writeOut("\n")
  spawn("node", [getBin("contract.mjs"), "doctor"], cwd)
  io.writeOut(`\n${getNextSteps(manager.manager)}`)
  return 0
}
