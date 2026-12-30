// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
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
export const RUNNABLE_LANGUAGES: readonly string[]
/**
 * One runnable example code block of a public export.
 *
 * @remarks
 * `specifier` is the import path of the first entry point that exports the item, for example
 * `my-package/build`. `name` is the export's name. `index` counts from 0 among the runnable examples of
 * that export. `language` is the fence language as written. `code` is the block's text, without the fence.
 *
 * @example
 * ```ts
 * import type { DocumentationExample } from "@maverickcer/internal-package-contract/documentation-examples"
 *
 * const example: DocumentationExample = {
 *   specifier: "my-package",
 *   name: "parse",
 *   index: 0,
 *   language: "ts",
 *   code: "console.log(parse('a'))",
 * }
 * console.log(example.name, example.index)
 * ```
 *
 * @see {@link listDocumentationExamples}
 */
export interface DocumentationExample {
  readonly specifier: string
  readonly name: string
  readonly index: number
  readonly language: string
  readonly code: string
}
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
 * @param cwd - The package's folder.
 * @param pkg - Its parsed `package.json`. Entry points come from `exports`;
 *   `internal-package-contract.apiTargets` maps a subpath to its baseline folder.
 * @returns The runnable examples, and `problems`: one message for each entry point whose API model is
 *   missing or is not JSON. When any model cannot be read, the examples of the entries that could be read
 *   are still returned. When no entry has a model, `examples` is empty.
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
export function listDocumentationExamples(
  cwd: string,
  pkg: Record<string, unknown>,
): { problems: string[]; examples: DocumentationExample[] }
