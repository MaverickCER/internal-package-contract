// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The node-floor CI job runs this from the checkout, on exactly the lowest Node.js engines.node allows, after it
// installs the packed package into <consumer>:
//
//   node scripts/smoke-floor.mjs <consumer>
//
// It runs the installed command the way a consumer's `npm run contract` would, from <consumer>/node_modules/.bin, and
// loads the errors catalog through the consumer's resolution, never from this checkout. The package leaves this file
// out of what it publishes (`!scripts/smoke-floor.mjs` in package.json `files`).

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { getIsEntryPoint } from "./entry-point.mjs"

/**
 * Runs the smoke test against the consumer folder the node-floor job installed the packed package into.
 * @param {string | undefined} consumer - the folder, from the command line.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io - where it prints.
 * @returns {Promise<number>} the exit code: 0 when the package works, 2 for a usage error.
 */
export async function runSmoke(consumer, io) {
  if (consumer === undefined) {
    io.writeError("Usage: node scripts/smoke-floor.mjs <consumer folder>\n")
    return 2
  }
  const folder = path.resolve(consumer)
  const bin = path.join(folder, "node_modules", ".bin", "internal-package-contract")
  const help = spawnSync(bin, ["--help"], { cwd: folder, encoding: "utf8" })
  assert.equal(
    help.status,
    0,
    `internal-package-contract --help exited ${String(help.status)}:\n${help.stderr}`,
  )
  assert.match(help.stdout, /^Usage: internal-package-contract \[command\] \[options\]/u)
  assert.match(help.stdout, /\bnode-floor\b/u)
  const resolver = createRequire(path.join(folder, "package.json"))
  const root = path.dirname(resolver.resolve("@maverickcer/internal-package-contract/package.json"))
  assert.ok(
    root.startsWith(path.join(folder, "node_modules")),
    `the package resolved outside the consumer: ${root}`,
  )
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json")).toString())
  const errorsEntry = manifest.exports["./errors"]
  const target =
    typeof errorsEntry === "string" ? errorsEntry : (errorsEntry.import ?? errorsEntry.default)
  const errors = await import(pathToFileURL(path.join(root, target)).href)
  assert.ok(Object.keys(errors).length > 0, "the errors catalog exports nothing")
  io.writeOut(`smoke-floor: internal-package-contract works on Node.js ${process.versions.node}\n`)
  return 0
}

// Stryker disable all: the process entry point, exercised by the node-floor job
if (getIsEntryPoint(import.meta.url)) {
  process.exitCode = await runSmoke(process.argv[2], {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
}
// Stryker restore all
