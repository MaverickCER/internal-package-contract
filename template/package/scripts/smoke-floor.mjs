#!/usr/bin/env node
// The node-floor CI job runs this from the checkout, on exactly the lowest Node.js engines.node allows:
//
//   node scripts/smoke-floor.mjs <consumer>
//
// <consumer> is a fresh folder with the packed package installed from its tarball, so this tests what a user installs.
// Load the package only through <consumer>/node_modules, never from this checkout, and call what a user's first lines
// would. The job has already loaded every export once (`exports.mjs`); this is where the package proves it works.

import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"

/**
 * Runs the smoke test against the consumer folder the node-floor job installed the packed package into.
 * @param {string | undefined} consumer - the folder, from the command line.
 * @returns {number} the exit code: 0 when the package works, 2 for a usage error.
 */
function runSmoke(consumer) {
  if (consumer === undefined) {
    process.stderr.write("Usage: node scripts/smoke-floor.mjs <consumer folder>\n")
    return 2
  }
  const resolver = createRequire(path.join(path.resolve(consumer), "package.json"))
  const { getPackageName } = resolver("{{name}}")
  assert.equal(getPackageName(), "{{name}}")
  process.stdout.write(`smoke-floor: {{name}} works on Node.js ${process.versions.node}\n`)
  return 0
}

process.exitCode = runSmoke(process.argv[2])
