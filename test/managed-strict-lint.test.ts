// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The runtime files sync copies into a consumer's src/_ipc/ and test/_ipc/ pass the strictest typed lint a consumer
// may run (typescript-eslint's strictTypeChecked and stylisticTypeChecked), so no consumer turns a rule off for them.
// template/test/ci-jobs.test.ts is left out: its imports resolve only in a consumer's layout, where its lint runs.
import { ESLint } from "eslint"
import path from "node:path"
import tseslint from "typescript-eslint"
import { describe, expect, it } from "vitest"
import { COPIES, MANAGED } from "../scripts/managed-files/inspect.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The copies are linted as they were written.
const ROOT = getSourceRoot(path.resolve(import.meta.dirname, ".."))
const COPIED = [...MANAGED, ...COPIES]
  .map((entry: { from: string }) => entry.from)
  .filter((from) => from.startsWith("runtime/") && from.endsWith(".ts"))

describe("managed runtime copies under a strict typed consumer lint", () => {
  it("covers every runtime file sync copies", () => {
    expect(COPIED.length).toBeGreaterThanOrEqual(10)
    expect(COPIED).toContain("runtime/no-node-fs.ts")
  })

  it("reports nothing", async () => {
    const eslint = new ESLint({
      cwd: ROOT,
      overrideConfigFile: true,
      ignore: false,
      overrideConfig: [
        ...tseslint.configs.strictTypeChecked,
        ...tseslint.configs.stylisticTypeChecked,
        {
          languageOptions: {
            parserOptions: { project: "./tsconfig.self.json", tsconfigRootDir: ROOT },
          },
        },
      ] as ESLint.Options["overrideConfig"],
    })
    const results = await eslint.lintFiles(COPIED)
    const messages = results.flatMap((result) =>
      result.messages.map(
        (m) =>
          `${path.relative(ROOT, result.filePath)}:${String(m.line)} ${String(m.ruleId)} ${m.message}`,
      ),
    )
    expect(messages).toEqual([])
  }, 120_000)
})
