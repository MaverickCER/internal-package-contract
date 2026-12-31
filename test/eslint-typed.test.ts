import { ESLint } from "eslint"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { TYPED_FILES, TYPED_RULES, createTypedConfig } from "../eslint-typed.mjs"

const FIXTURE = path.join(import.meta.dirname, "fixtures", "lint-typed")

/** Lints the fixture files with the typed block alone, against the fixture's own tsconfig. */
async function getLint(
  files: string[],
  options: Parameters<typeof createTypedConfig>[0] = { tsconfigRootDir: FIXTURE },
) {
  const eslint = new ESLint({
    cwd: FIXTURE,
    overrideConfigFile: true,
    overrideConfig: createTypedConfig(options),
    ignore: false,
  })
  const results = await eslint.lintFiles(files)
  return results.flatMap((result) =>
    result.messages
      // An ignored file reports a notice with no rule; a parse failure is fatal and still counts.
      .filter((message) => message.ruleId !== null || message.fatal === true)
      .map(
        (message) =>
          `${path.relative(FIXTURE, result.filePath).split(path.sep).join("/")}:${String(message.line)} ${String(message.ruleId)}`,
      ),
  )
}

describe("createTypedConfig()", () => {
  it("reports a dropped promise, a promise used as a condition and an await on a plain value", async () => {
    expect(await getLint(["src/floating.ts"])).toEqual([
      "src/floating.ts:4 @typescript-eslint/no-floating-promises",
      "src/floating.ts:8 @typescript-eslint/no-misused-promises",
      "src/floating.ts:12 @typescript-eslint/return-await",
      "src/floating.ts:12 @typescript-eslint/await-thenable",
    ])
  }, 180_000)

  it("passes code that awaits or returns its promises", async () => {
    expect(await getLint(["src/handled.ts"])).toEqual([])
  }, 180_000)

  it("leaves out what ignores names", async () => {
    expect(
      await getLint(["src/floating.ts"], {
        tsconfigRootDir: FIXTURE,
        ignores: ["src/floating.ts"],
      }),
    ).toEqual([])
  }, 180_000)

  it("turns on exactly the promise rules and the ones for mistakes a type shows, as errors, over source, tests and examples by default", () => {
    const [block, ...rest] = createTypedConfig({ tsconfigRootDir: FIXTURE })
    expect(rest).toEqual([])
    expect(block?.rules).toEqual(TYPED_RULES)
    expect(Object.keys(TYPED_RULES)).toEqual([
      "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/no-misused-promises",
      "@typescript-eslint/await-thenable",
      "@typescript-eslint/return-await",
      "@typescript-eslint/switch-exhaustiveness-check",
      "@typescript-eslint/require-array-sort-compare",
      "@typescript-eslint/no-for-in-array",
      "@typescript-eslint/no-array-delete",
    ])
    expect(block?.files).toEqual([...TYPED_FILES])
    expect(block?.languageOptions?.["parserOptions"]).toEqual({
      projectService: true,
      tsconfigRootDir: FIXTURE,
    })
  })

  it("refuses a missing or relative tsconfigRootDir, and says what to pass", () => {
    const message =
      'createTypedConfig() needs tsconfigRootDir, the package root as an absolute path; it got "pkg". Pass createTypedConfig({ tsconfigRootDir: import.meta.dirname }) in eslint.config.js.'
    expect(() => createTypedConfig({ tsconfigRootDir: "pkg" })).toThrow(message)
    // @ts-expect-error: a JavaScript caller can pass a value the type forbids, and this is the guard that handles it
    expect(() => createTypedConfig(undefined)).toThrow("it got undefined.")
  })
})
