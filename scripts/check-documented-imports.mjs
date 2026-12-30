// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `DocumentedImports` check (see checks/documented-imports.ts). Reads package.json and every
// tracked file `readMode` accepts (scripts/documented-imports.mjs), and prints one JSON envelope:
// `{ ok: true, state, ... }` or `{ ok: false, error }`. The policy decides the verdict.

import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { getDocumentedImportProblems, readMode } from "./documented-imports.mjs"
import { getIsEntryPoint } from "./entry-point.mjs"

/**
 * @param {string} cwd - the package root, inside a git working tree.
 * @returns {{ ok: true } & ReturnType<typeof getDocumentedImportProblems> | { ok: false, error: string }}
 */
export function scanDocumentedImports(cwd) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"))
  } catch (error) {
    return {
      ok: false,
      error: `package.json could not be read as JSON (${error instanceof Error ? error.message : String(error)}).`,
    }
  }
  let listed
  try {
    listed = execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" })
  } catch (error) {
    return {
      ok: false,
      error: `git ls-files failed (${error instanceof Error ? error.message : String(error)}); the check reads the files git tracks, so it runs inside the package's git working tree.`,
    }
  }
  const files = []
  for (const file of listed.split("\0")) {
    if (file === "" || readMode(file) === undefined) continue
    let text
    try {
      text = readFileSync(path.join(cwd, file), "utf8")
    } catch {
      // Tracked but deleted in the working tree: nothing a reader can copy from it.
      continue
    }
    files.push({ file, text })
  }
  return { ok: true, ...getDocumentedImportProblems({ manifest: manifest ?? {}, files }) }
}

// Stryker disable all: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  process.stdout.write(JSON.stringify(scanDocumentedImports(process.cwd())))
}
// Stryker restore all
