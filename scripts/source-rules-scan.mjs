// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Runs the rules a library's source must pass (scripts/eslint/source-rules.mjs) over `src/`, whatever the package's own
// ESLint config says. `check-source-rules.mjs` prints the result for the `SourceRules` check.
import { existsSync } from "node:fs"
import path from "node:path"
import { ESLint } from "eslint"
import { createSourceConfig } from "./eslint/source-rules.mjs"

/**
 * @param {string} cwd - the package root.
 * @returns {Promise<{ state: "none" } | { state: "checked", files: number, typed: boolean, excused: number, problems: string[] }>}
 *   `none` without a `src/` folder. Otherwise how many files were read, whether the rules that read types ran, how many
 *   findings an `eslint-disable` comment excuses, and each finding that is left.
 */
export async function scanSource(cwd) {
  if (!existsSync(path.join(cwd, "src"))) return { state: "none" }
  const typed = existsSync(path.join(cwd, "tsconfig.json"))
  const config = createSourceConfig(cwd, typed)
  const rules = new Set(config.flatMap((block) => Object.keys(block.rules ?? {})))
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: config,
    errorOnUnmatchedPattern: false,
  })
  const results = await eslint.lintFiles(["src"])
  return {
    state: "checked",
    files: results.length,
    typed,
    excused: results.reduce((total, result) => total + result.suppressedMessages.length, 0),
    problems: results.flatMap((result) => {
      const file = path.relative(cwd, result.filePath).split(path.sep).join("/")
      // A message with no rule is a file ESLint cannot read. One with a rule of another plugin is a comment that names
      // a rule the package's own config loads, which this config does not know.
      return result.messages
        .filter(({ ruleId }) => ruleId === null || rules.has(ruleId))
        .map(
          ({ line, ruleId, message }) =>
            `${file}:${String(line ?? 1)} [${ruleId ?? "unreadable"}] ${message}`,
        )
    }),
  }
}
