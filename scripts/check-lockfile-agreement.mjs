// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `LockfileAgreement` check (see checks/lockfile-agreement.ts). Prints one JSON envelope: `absent`
// when the working directory has no package-lock.json, `current` when the lockfile records every dependency field of
// package.json and of each workspace package as they declare it, `problem` with each disagreement otherwise. The rule
// is scripts/lockfile-agreement.mjs.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { judgeLockfileAgreement } from "./lockfile-agreement.mjs"
import { discoverWorkspaces } from "./workspaces.mjs"

const CWD = process.cwd()
const REINSTALL = "Run `npm install` to write it again."

/**
 * @param {string} rel - a file relative to the working directory.
 * @returns {{ value: unknown } | { problem: string }} its parsed JSON, or what stops the check reading it.
 */
function readJson(rel) {
  let text
  try {
    text = readFileSync(path.join(CWD, rel), "utf8")
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code
    return {
      problem: `${rel} cannot be read (${String(code)}), so the check cannot compare package-lock.json with package.json. Make it a file you can read, then run the contract again.`,
    }
  }
  try {
    return { value: JSON.parse(text) }
  } catch {
    return {
      problem: `${rel} is not JSON, so the check cannot compare it with package.json. ${rel === "package-lock.json" ? REINSTALL : "Fix it and run the contract again."}`,
    }
  }
}

/** @returns {{ ok: true, state: string, problems?: string[] }} the envelope. */
function inspect() {
  if (!existsSync(path.join(CWD, "package-lock.json"))) return { ok: true, state: "absent" }
  const lock = readJson("package-lock.json")
  if ("problem" in lock) return { ok: true, state: "problem", problems: [lock.problem] }
  /** @type {string[]} */
  const problems = []
  /** @type {{ dir: string, manifest: Record<string, unknown> }[]} */
  const manifests = []
  let dirs = []
  try {
    dirs = discoverWorkspaces(CWD).map((workspace) => workspace.dir)
  } catch (error) {
    problems.push(
      `The check cannot find the workspace packages to compare with package-lock.json. Fix this first: ${/** @type {Error} */ (error).message}`,
    )
  }
  for (const dir of ["", ...dirs]) {
    const rel = dir === "" ? "package.json" : `${dir}/package.json`
    const read = readJson(rel)
    if ("problem" in read) problems.push(read.problem)
    else if (typeof read.value !== "object" || read.value === null || Array.isArray(read.value))
      problems.push(
        `${rel} is not a JSON object, so the check cannot compare it with package-lock.json. Fix it.`,
      )
    else manifests.push({ dir, manifest: /** @type {Record<string, unknown>} */ (read.value) })
  }
  problems.push(...judgeLockfileAgreement({ manifests, lock: lock.value }))
  return problems.length === 0
    ? { ok: true, state: "current" }
    : { ok: true, state: "problem", problems }
}

process.stdout.write(JSON.stringify(inspect()))
