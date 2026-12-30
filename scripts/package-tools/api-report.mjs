// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Drift check for the committed Markdown API report (`docs/api-report/`, the `typedoc --options
// typedoc.markdown.json` output). It regenerates the report into a temp directory and compares the whole tree,
// so an added, removed or changed file all count as drift. A change to the public API surface then cannot land
// without the report, and the diff a reviewer reads, being updated too. A report that is not committed yet
// fails the same way. The `ApiDocsReport` check gates the same thing inside the contract (checks/standard.ts).

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"

/** What a package installs to generate the report: the optional peers this package declares. */
const INSTALL =
  "Install typedoc and typedoc-plugin-markdown as devDependencies: `npm install --save-dev typedoc@^0.28.20 typedoc-plugin-markdown@^4.13.1`."

/**
 * @param {string} dir
 * @returns {string[]} every file under it, as paths relative to it, sorted.
 */
export function listFiles(dir) {
  const out = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else out.push(path.relative(dir, full))
    }
  }
  if (existsSync(dir)) walk(dir)
  return out.sort()
}

/**
 * @param {string} committed - the committed report's directory.
 * @param {string} fresh - a freshly generated one.
 * @returns {{ committed: string[], added: string[], removed: string[], changed: string[] }}
 */
export function compareReports(committed, fresh) {
  const had = listFiles(committed)
  const now = listFiles(fresh)
  return {
    committed: had,
    added: now.filter((f) => !had.includes(f)),
    removed: had.filter((f) => !now.includes(f)),
    changed: now
      .filter((f) => had.includes(f))
      .filter(
        (f) => !readFileSync(path.join(fresh, f)).equals(readFileSync(path.join(committed, f))),
      ),
  }
}

/**
 * @param {string} root - the package's root.
 * @returns {string} the path of the typedoc the package installed (its package.json `bin`).
 * @throws {Error} when the package has no typedoc installed.
 */
function getTypedocBin(root) {
  const require = createRequire(path.join(root, "package.json"))
  const manifest = require.resolve("typedoc/package.json")
  const { bin } = JSON.parse(String(readFileSync(manifest)))
  return path.join(path.dirname(manifest), typeof bin === "string" ? bin : bin.typedoc)
}

/**
 * Runs the package's own typedoc with Node (no `npx`, which a plain spawn cannot start on Windows). typedoc's messages
 * go to standard error as it prints them.
 * @param {string} root - the package's root.
 * @param {string} into - where to write the report.
 * @param {{ spawn?: typeof spawnSync, getBin?: (root: string) => string }} [seams]
 * @returns {{ problem?: string }} a problem when no report was generated, naming why.
 */
export function generateReport(root, into, seams = {}) {
  let bin
  try {
    bin = (seams.getBin ?? getTypedocBin)(root)
  } catch {
    return {
      problem: `typedoc is not installed in this package, so the report cannot be generated. ${INSTALL}`,
    }
  }
  const result = (seams.spawn ?? spawnSync)(
    process.execPath,
    [bin, "--options", "typedoc.markdown.json", "--out", into],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] },
  )
  if (result.error !== undefined) {
    return { problem: `typedoc could not start (${result.error.message}). ${INSTALL}` }
  }
  if (result.status !== 0) {
    const how =
      result.status === null
        ? `was stopped by ${String(result.signal)}`
        : `exited with code ${String(result.status)}`
    return {
      problem: `typedoc ${how}, so no report was generated. Its messages are above: fix each one (with treatValidationWarningsAsErrors set, a warning counts as an error), then run \`npm run docs:api:report\`.`,
    }
  }
  return {}
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv - unused: the command takes no arguments.
 * @param {string} options.cwd - the package's root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{ generate?: (cwd: string, into: string) => { problem?: string } | void }} [options.hooks] - how the report
 *   is regenerated.
 * @returns {number} the exit code.
 */
export function run({ cwd, io, hooks = {} }) {
  const generate = hooks.generate ?? generateReport
  const fresh = mkdtempSync(path.join(tmpdir(), "api-report-"))
  try {
    let generated
    try {
      generated = generate(cwd, fresh)
    } catch (error) {
      generated = {
        problem: `generating the report failed: ${error instanceof Error ? error.message : String(error)}. Run \`npm run docs:api:report\` to see the whole error, and fix what it names.`,
      }
    }
    if (generated?.problem !== undefined) {
      io.writeError(`\nAPI report: ${generated.problem}\n`)
      return 1
    }
    const { committed, added, removed, changed } = compareReports(
      path.join(cwd, "docs/api-report"),
      fresh,
    )
    const fail = (message, detail = "") => {
      io.writeError(`\nAPI report drift: ${message}\n`)
      io.writeError("Run `npm run docs:api:report` and commit docs/api-report/.\n")
      io.writeError(detail)
      return 1
    }
    if (committed.length === 0) return fail("docs/api-report/ is not committed yet")
    const detail = [
      ["new:    ", added],
      ["removed:", removed],
      ["changed:", changed],
    ]
      .filter(([, files]) => files.length > 0)
      .map(([label, files]) => `  ${label} ${files.join(", ")}\n`)
    if (detail.length > 0) return fail("the committed report is out of date", detail.join(""))
    io.writeOut(`API report is current (${String(committed.length)} file(s)).\n`)
    return 0
  } finally {
    rmSync(fresh, { recursive: true, force: true })
  }
}
