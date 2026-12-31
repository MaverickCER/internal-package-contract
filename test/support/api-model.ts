// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * The rolled-up declarations ApiContract writes beside a model, reduced to what a reader of shipped names needs: one
 * `export { ... }` line naming each top-level member of the model, under its own name.
 * @param modelText - a model as written, such as `baseline.api.json`.
 * @returns the rollup's text, or undefined when the text is not a model, so a test of an unreadable model gets none.
 */
export function getRollupOf(modelText: string): string | undefined {
  let model: unknown
  try {
    model = JSON.parse(modelText)
  } catch {
    // Not JSON: the reader reports the model, so no rollup is written beside it.
    return undefined
  }
  const entry = (model as { members?: { members?: { name?: unknown }[] }[] } | null)?.members?.[0]
  if (!Array.isArray(entry?.members)) return undefined
  const names = [...new Set(entry.members.map((member) => String(member.name)))]
  return `export { ${names.join(", ")} }\n`
}

/**
 * Writes a model and, as ApiContract does, its rolled-up declarations beside it: `baseline.d.ts` beside
 * `baseline.api.json`, `current.d.ts` beside `current.api.json`. A test of a missing rollup writes the model alone.
 * @param root - the package.
 * @param rel - the model's path from `root`.
 * @param modelText - the model as written.
 */
export function writeModel(root: string, rel: string, modelText: string): void {
  writeModelFile(path.join(root, rel), modelText)
}

/**
 * {@link writeModel}, given the model's absolute path.
 * @param file - the model's path, such as `<package>/.repo-contract/api-contract/index/baseline.api.json`.
 * @param modelText - the model as written.
 */
export function writeModelFile(file: string, modelText: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, modelText)
  const rollup = getRollupOf(modelText)
  if (rollup !== undefined) writeFileSync(file.replace(/\.api\.json$/u, ".d.ts"), rollup)
}
