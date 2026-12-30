#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Re-pins every workflow that calls one of a dependency's reusable workflows.
//
//   node repin-workflows.mjs <dependency> <commit-sha> <release-tag>
//
// A caller pins a reusable workflow by commit SHA, never by a branch. Whoever can push to that branch could
// otherwise run code with the caller's permissions and, for the release workflow, publish the caller. The pin
// carries the release it corresponds to in a trailing comment:
//
//   uses: MaverickCER/internal-package-contract/.github/workflows/release-npm-changesets.yml@<sha> # v0.16.0
//
// `dependency-pin-sync.yml` runs this right after it moves the devDependency, and `upgrade` runs it after the
// install. That way the workflow code a repository runs never drifts from the version of the package it installs.
// A SHA that is not 40 hex characters is refused.

import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"

import { escapeRegExp } from "./escape-regexp.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"
import { getIsEntryPoint } from "./entry-point.mjs"

const FULL_SHA = /^[0-9a-f]{40}$/

/**
 * @param {string} text - a workflow file.
 * @param {string} dependency - the package whose workflows are pinned, e.g. `internal-package-contract`. A scoped
 *   npm name (`@maverickcer/internal-package-contract`) names the repository by its unscoped part, which is what
 *   a `uses:` line carries.
 * @param {string} sha - the 40-hex commit to pin to.
 * @param {string} ref - the release tag that commit is, written in the trailing comment.
 * @returns {{ text: string, changed: number }} the rewritten text and how many `uses:` lines changed.
 */
export function getRepinWorkflowText(text, dependency, sha, ref) {
  if (!FULL_SHA.test(sha))
    throw new Error(
      `Not a full commit SHA: ${JSON.stringify(sha)}. Pass the 40-character commit SHA.`,
    )
  const repository = dependency.replace(/^@[^/]+\//u, "")
  const pattern = new RegExp(
    `(uses:\\s*[\\w.-]+/${escapeRegExp(repository)}/\\.github/workflows/[\\w.-]+\\.ya?ml@)[^\\s#]+(?:[ \\t]*#[^\\n]*)?`,
    "g",
  )
  let changed = 0
  const next = text.replace(pattern, (match, head) => {
    const rewritten = `${head}${sha} # ${ref}`
    if (rewritten !== match) changed += 1
    return rewritten
  })
  return { text: next, changed }
}

/**
 * @param {string} dir - the repository root.
 * @param {string} dependency
 * @param {string} sha
 * @param {string} ref
 * @returns {string[]} the workflow files that were rewritten.
 */
export function getRepinWorkflows(dir, dependency, sha, ref) {
  const workflows = path.join(dir, ".github", "workflows")
  const rewritten = []
  let entries
  try {
    entries = readdirSync(workflows)
  } catch {
    return rewritten
  }
  for (const entry of entries.filter((name) => /\.ya?ml$/.test(name))) {
    const file = path.join(workflows, entry)
    const before = readFileSync(file).toString()
    const { text, changed } = getRepinWorkflowText(before, dependency, sha, ref)
    if (changed > 0) {
      writeFileAtomic(file, text)
      rewritten.push(path.join(".github", "workflows", entry))
    }
  }
  return rewritten
}

/**
 * The command's body.
 * @param {readonly string[]} argv - `<dependency> <commit-sha> <release-tag>`.
 * @param {string} dir - the repository root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io - where output goes.
 * @returns {number} the process exit code.
 */
export function run(argv, dir, io) {
  const [dependency, sha, ref] = argv
  if (!dependency || !sha || !ref) {
    io.writeError("Usage: repin-workflows.mjs <dependency> <commit-sha> <release-tag>\n")
    return 1
  }
  const files = getRepinWorkflows(dir, dependency, sha, ref)
  io.writeOut(
    files.length === 0
      ? "No workflow pins this dependency; nothing re-pinned.\n"
      : `Re-pinned ${files.join(", ")} to ${sha.slice(0, 7)} (${ref}).\n`,
  )
  return 0
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression, ArrowFunction, ObjectLiteral: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression, ArrowFunction, ObjectLiteral
