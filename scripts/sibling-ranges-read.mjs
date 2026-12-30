// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `SiblingRanges` check (see checks/sibling-ranges.ts). Prints one JSON envelope with the text of
// package.json in the working directory, or `state: "none"` when there is none. The policy asks the registry and
// decides the verdict.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { getIsEntryPoint } from "./entry-point.mjs"

/**
 * @param {string} cwd - the package's root.
 * @returns {{ ok: true, state: "read", packageJson: string } | { ok: true, state: "none" }} the envelope.
 */
export function readManifest(cwd) {
  const file = path.join(cwd, "package.json")
  return existsSync(file)
    ? { ok: true, state: "read", packageJson: readFileSync(file).toString() }
    : { ok: true, state: "none" }
}

// Stryker disable ConditionalExpression, CallExpression: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url))
  process.stdout.write(JSON.stringify(readManifest(process.cwd())))
// Stryker restore ConditionalExpression, CallExpression
