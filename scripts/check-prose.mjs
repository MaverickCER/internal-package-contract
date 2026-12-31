// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `Prose` check (see checks/prose.ts). Reads every tracked file `getIsProseFile` accepts
// and prints one JSON envelope: `{ ok: true, findings, files }` or `{ ok: false, error }`. The policy
// decides the verdict.

import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  getIsGenerated,
  getIsHistoryFile,
  getIsProseFile,
  getProseDashLines,
  getProseHistoryLines,
  getProseLegalLines,
} from "./prose.mjs"
import { getIsEntryPoint } from "./entry-point.mjs"

/**
 * @param {string} cwd - the package root, inside a git working tree.
 * @returns {{ ok: true, files: number, findings: { file: string, line: number }[], words?: { file: string, line: number, kind: "history" | "legal" }[] } | { ok: false, error: string }}
 *   `words` lists history and legal-claim words, and is left out when there are none.
 */
export function scanProse(cwd) {
  let listed
  try {
    listed = execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" })
  } catch (error) {
    return {
      ok: false,
      error: `git ls-files failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const files = listed.split("\0").filter((file) => file !== "" && getIsProseFile(file))
  const findings = []
  /** @type {{ file: string, line: number, kind: "history" | "legal" }[]} */
  const words = []
  for (const file of files) {
    let text
    try {
      text = readFileSync(path.join(cwd, file), "utf8")
    } catch {
      continue
    }
    if (getIsGenerated(text)) continue
    for (const line of getProseDashLines(file, text)) findings.push({ file, line })
    if (getIsHistoryFile(file))
      for (const line of getProseHistoryLines(file, text))
        words.push({ file, line, kind: "history" })
    for (const line of getProseLegalLines(file, text)) words.push({ file, line, kind: "legal" })
  }
  return { ok: true, files: files.length, findings, ...(words.length > 0 ? { words } : {}) }
}

// Stryker disable all: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  process.stdout.write(JSON.stringify(scanProse(process.cwd())))
}
// Stryker restore all
