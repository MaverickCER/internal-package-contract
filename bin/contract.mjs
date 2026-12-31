#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The executable this standard ships: `internal-package-contract`.
//
// With no command it runs the consumer's contract. The checks come from `contract.ts`, resolved next to this
// file, so the definition is always the installed package's. The working directory is never overridden, so
// every check reads the consumer's repository. The package owns the contract; the consumer owns the context.
//
// A command word dispatches to its script under `scripts/`. `scripts/contract-help.mjs` holds the one table of
// commands and options; `--help` prints it, and `SurfaceContract` baselines it. A word that is neither an option
// nor a command is refused, because a typo would otherwise start a run that can take hours.
//
// A consumer's package.json needs only `{ "scripts": { "contract": "internal-package-contract" } }`.
//
// The run flags are `--checks a,b` / `--skip a,b`, `--scope affected|full|auto` with `--base <ref>`, `--changed`,
// `--strict` / `--no-strict`, `--json`, `--format <name>`, `--logs <mode>`, `--lock-wait <minutes>`, `--explain <Check>`
// (which prints a check's doc comment and exits), and `--workspaces` / `--workspace <name>` for a repository of
// several packages. `scripts/contract-run.mjs` and the modules it imports
// read them. The executors the checks spawn live in this package's own node_modules/.bin when it is a `file:`
// dependency, so every node_modules/.bin above this file is put on PATH first.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  getCommandHelp,
  getHelpText,
  getUnknownCommand,
  getWantsHelp,
} from "../scripts/contract-help.mjs"
import { runContract } from "../scripts/contract-run.mjs"
import {
  runWorkspaces,
  spawnContract,
  getWorkspaceRequest,
} from "../scripts/contract-workspaces.mjs"
import { installLastResort } from "../scripts/last-resort.mjs"
import { getNodeProblem } from "../scripts/node-version.mjs"

installLastResort(process)

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// An older Node fails later and further from the cause, so it is named first.
const TOO_OLD = getNodeProblem(
  process.versions.node,
  JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json")).toString()).engines?.node ?? "",
)
if (TOO_OLD !== undefined) {
  process.stderr.write(TOO_OLD)
  process.exit(1)
}

// Subcommand dispatch.
if (getUnknownCommand(process.argv.slice(2)) !== undefined) {
  process.stderr.write(getUnknownCommand(process.argv.slice(2)))
  process.exitCode = 1
} else if (getWantsHelp(process.argv.slice(2))) {
  process.stdout.write(getCommandHelp(process.argv[2]) ?? getHelpText())
} else if (
  process.argv.includes("--explain") ||
  process.argv.some((a) => a.startsWith("--explain="))
) {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "contract-explain.mjs")).href
  )
  process.exitCode = run(process.argv.slice(2), PACKAGE_ROOT, {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "init") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "init", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
    hooks: { packageRoot: PACKAGE_ROOT },
  })
} else if (process.argv[2] === "exceptions") {
  const { runInventory } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "exceptions-inventory.mjs")).href
  )
  runInventory(process.argv.slice(3), process.cwd(), process.stdout)
} else if (process.argv[2] === "sync-benchmark-guides") {
  const { syncGuides } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "benchmark-guides.mjs")).href
  )
  const written = syncGuides(process.cwd())
  process.stdout.write(
    written.length === 0
      ? "Benchmark guides are already identical to the canonical ones.\n"
      : `Updated ${written.join(", ")}.\n`,
  )
} else if (process.argv[2] === "add") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "recipes", "apply.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "promote") {
  const { promote } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "adoption", "mode.mjs")).href
  )
  const config = await loadContractConfig()
  process.exitCode = promote(process.argv.slice(3), process.cwd(), Object.keys(config.checks), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "generate") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "generate", "run.mjs")).href
  )
  process.exitCode = await run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "env") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "env", "run.mjs")).href
  )
  process.exitCode = await run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "skill") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "skill", "run.mjs")).href
  )
  process.exitCode = run(process.argv.slice(3), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "mutation") {
  process.argv.splice(2, 1)
  await import(pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "run-mutation-changed.mjs")).href)
} else if (process.argv[2] === "report") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "report", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "commit-stage") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "commit-stage", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
    hooks: { packageRoot: PACKAGE_ROOT },
  })
} else if (process.argv[2] === "verify-release") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "verify-release", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "verify-consumers") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "verify-consumers", "run.mjs")).href
  )
  process.exitCode = run(process.argv.slice(3), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "node-floor") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "node-floor", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "tool") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "package-tools", "index.mjs")).href
  )
  process.exitCode = await run(process.argv.slice(3), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "doctor") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "doctor", "run.mjs")).href
  )
  process.exitCode = await run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    packageRoot: PACKAGE_ROOT,
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "new") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "new", "adr.mjs")).href
  )
  process.exitCode = run(process.argv.slice(3), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "upgrade") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "upgrade", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "sync") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "managed-files", "sync.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    packageRoot: PACKAGE_ROOT,
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  })
} else if (process.argv[2] === "site") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "site", "render-site.mjs")).href
  )
  process.exitCode = await run(process.argv.slice(3), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
} else if (process.argv[2] === "install-hooks") {
  await import(pathToFileURL(path.join(PACKAGE_ROOT, "bin", "install-hooks.mjs")).href)
} else if (process.argv[2] === "release-files") {
  const { run } = await import(
    pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "release-files", "run.mjs")).href
  )
  process.exitCode = run({
    argv: process.argv.slice(3),
    cwd: process.cwd(),
    io: {
      writeOut: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
    seams: { bin: fileURLToPath(import.meta.url), env: process.env },
  })
} else if (process.argv[2] === "update-baseline") {
  await import(pathToFileURL(path.join(PACKAGE_ROOT, "bin", "update-baseline.mjs")).href)
  // update-baseline sets its own exit behaviour; nothing else to do here.
} else {
  try {
    await runConsumerContract()
  } catch (error) {
    // A mistake in how the command was typed is told in one line; anything else keeps its stack.
    if (!(error instanceof Error) || error.usage !== true) throw error
    process.stderr.write(`internal-package-contract: ${error.message}\n`)
    process.exitCode = 1
  }
}

async function runConsumerContract() {
  const { runRepoContract } = await import("repo-contract")

  // The checks spawn the executors this package owns (prettier, eslint, tsc,
  // vitest, publint, attw, licensee, secretlint, knip, jscpd, depcruise,
  // crap4ts, stryker, actionlint, linkinator, markdownlint-cli2). When this
  // package is a plain `file:` devDependency of a standalone repo (not an npm
  // workspace), npm symlinks it but does NOT hoist its dependencies. Those
  // executors then live only in THIS package's own node_modules/.bin, not on the
  // PATH npm set up for `npm run contract`. Prepend every node_modules/.bin
  // between this file and the filesystem root so the executors resolve wherever
  // npm actually placed them.
  const binDirs = []
  for (let dir = PACKAGE_ROOT; ;) {
    const bin = path.join(dir, "node_modules", ".bin")
    if (existsSync(bin)) binDirs.push(bin)
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  if (binDirs.length > 0) {
    process.env.PATH = [...binDirs, process.env.PATH ?? ""].join(path.delimiter)
  }

  const config = await loadContractConfig()

  // `--workspaces` and `--workspace <name>` run the contract in the workspace packages (scripts/contract-workspaces.mjs).
  if (getWorkspaceRequest(process.argv.slice(2)) !== undefined) {
    runWorkspaces({
      root: process.cwd(),
      argv: process.argv.slice(2),
      env: process.env,
      available: Object.keys(config.checks),
      out: process.stdout,
      spawn: (input) => spawnContract({ ...input, executable: fileURLToPath(import.meta.url) }),
    })
    return
  }

  await runContract({
    runRepoContract,
    config,
    cwd: process.cwd(),
    title: "internal-package-contract",
  })
}

/** @returns {Promise<{ checks: Record<string, unknown> }>} this package's contract, whose checks a consumer runs. */
async function loadContractConfig() {
  const configUrl = pathToFileURL(path.join(PACKAGE_ROOT, "contract.ts")).href
  const { register } = await import("tsx/esm/api")
  const unregister = register()
  const { default: config } = await import(configUrl)
  await unregister()
  return config
}
