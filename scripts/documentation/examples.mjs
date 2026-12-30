// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Every `@example` code block of a package's public exports, read from the same API model the documentation manifest is
// built from, preferring each target's `current.api.json` so the examples are the source's as it is. A package's own test compiles and runs each one, so an example a developer copies from a
// hover, the docs site or `documentation.json` is known to work. Which runtime, globals and aliases an example needs
// are the package's to supply, so the running stays in the package's test; finding the examples is shared here.

import { buildManifest, getUniqueExports } from "./manifest.mjs"

/**
 * Fence languages whose code is TypeScript or JavaScript, so a test can compile and run it.
 *
 * @remarks
 * The list is `ts`, `tsx`, `typescript`, `js`, `jsx`, `javascript` and `mjs`. {@link listDocumentationExamples}
 * keeps an example only when its fence language is in this list, so a `json` or `sh` example is not
 * returned. The array is frozen.
 *
 * @example
 * ```ts
 * import { RUNNABLE_LANGUAGES } from "@maverickcer/internal-package-contract/documentation-examples"
 *
 * console.log(RUNNABLE_LANGUAGES.includes("ts")) // true
 * console.log(RUNNABLE_LANGUAGES.includes("json")) // false
 * ```
 *
 * @see {@link listDocumentationExamples}
 */
export const RUNNABLE_LANGUAGES = Object.freeze([
  "ts",
  "tsx",
  "typescript",
  "js",
  "jsx",
  "javascript",
  "mjs",
])

/**
 * Reads every runnable `@example` code block of a package's public exports.
 *
 * @remarks
 * The examples come from the same API model the documentation manifest is built from. For each public entry
 * point, the model is the target's `.repo-contract/api-contract/<folder>/current.api.json` when it exists,
 * else its committed `baseline.api.json`, so the examples are the source's as it is. A `current.api.json`
 * that exists but is not JSON is reported in `problems` and that entry point gives no examples. Each export
 * is listed once, under the first entry that exports it, and its examples are numbered from 0 in the order
 * the model holds them. An example whose fence language is not in {@link RUNNABLE_LANGUAGES} is skipped and
 * takes no number.
 *
 * Running the examples is the package's job, since the runtime, globals and aliases an example needs are
 * the package's to supply. The function only reads files; it executes no example code and writes nothing.
 *
 * @param {string} cwd - the package.
 * @param {Record<string, any>} pkg - its parsed `package.json`. Entry points come from `exports`;
 *   `internal-package-contract.apiTargets` maps a subpath to its baseline folder.
 * @returns {{ problems: string[], examples: { specifier: string, name: string, index: number, language: string, code: string }[] }}
 * each runnable example under the first entry that exports it, numbered from 0 per export; `problems` has
 * one message for each entry point whose API model is missing or is not JSON. Entries whose model could be
 * read still give their examples; with no readable model, `examples` is empty.
 * @example
 * ```ts
 * import { readFileSync } from "node:fs"
 * import { listDocumentationExamples } from "@maverickcer/internal-package-contract/documentation-examples"
 *
 * const pkg = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, unknown>
 * const { problems, examples } = listDocumentationExamples(process.cwd(), pkg)
 * for (const example of examples) console.log(example.specifier, example.name, example.index, example.language)
 * console.log(problems)
 * ```
 *
 * @see {@link RUNNABLE_LANGUAGES}
 * @see {@link DocumentationExample}
 */
export function listDocumentationExamples(cwd, pkg) {
  const { problems, manifest } = buildManifest(cwd, pkg, { preferCurrent: true })
  /** @type {{ specifier: string, name: string, index: number, language: string, code: string }[]} */
  const examples = []
  for (const { entry, item } of getUniqueExports(manifest)) {
    let index = 0
    for (const example of Object.values(item.examples ?? {})) {
      if (!RUNNABLE_LANGUAGES.includes(String(example.language))) continue
      examples.push({
        specifier: String(entry.specifier),
        name: String(item.name),
        index,
        language: String(example.language),
        code: String(example.code),
      })
      index += 1
    }
  }
  return { problems, examples }
}
