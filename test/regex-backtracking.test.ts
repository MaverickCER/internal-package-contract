// ASVS 5.0 1.3.12: no pattern IPC ships may backtrack super-linearly. The rule analyses each regex literal and each
// `new RegExp("...")` with a constant source. A pattern built from a value at run time is the caller's own text.
// ASVS 5.0 15.3.5: every comparison IPC ships is strict (`===`, `!==`), so no value is coerced before it is compared.
import path from "node:path"

import { ESLint } from "eslint"
import regexp from "eslint-plugin-regexp"
import tseslint from "typescript-eslint"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const RULE = "regexp/no-super-linear-backtracking"
const STRICT = "eqeqeq"
/** What the package ships and runs, as package.json `files` lists it, declaration files aside. */
const SHIPPED = [
  "bin/**/*.mjs",
  "checks/**/*.ts",
  "config/**/*.{mjs,cjs,js}",
  "runtime/**/*.ts",
  "reexports/**/*.ts",
  "scripts/**/*.{mjs,ts,js}",
  "contract.ts",
  "logs.ts",
  "eslint.config.mjs",
  "prettier.config.mjs",
]

function getLinter(): ESLint {
  return new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      { ignores: ["**/*.d.mts", "**/*.d.ts", "**/node_modules/**"] },
      {
        files: ["**/*.ts", "**/*.mjs", "**/*.cjs", "**/*.js"],
        languageOptions: { parser: tseslint.parser },
        plugins: { regexp },
        rules: { [RULE]: "error", [STRICT]: ["error", "always"] },
      },
    ],
  })
}

/** The shipped source, linted once for every rule here. */
let linted: Promise<ESLint.LintResult[]> | undefined
const getShipped = (): Promise<ESLint.LintResult[]> => (linted ??= getLinter().lintFiles(SHIPPED))

/** Each message of `rule`, and each file that does not parse, as `file:line message`. */
async function getFindings(rule: string): Promise<string[]> {
  return (await getShipped()).flatMap((result) =>
    result.messages
      .filter((message) => message.ruleId === rule || message.fatal === true)
      .map(
        (message) =>
          `${path.relative(ROOT, result.filePath)}:${String(message.line)} ${message.message}`,
      ),
  )
}

describe("regular expressions and backtracking", { timeout: 300_000 }, () => {
  it("finds no pattern in the shipped source that can backtrack super-linearly", async () => {
    const results = await getShipped()
    const found = results.flatMap((result) =>
      result.messages
        .filter((message) => message.ruleId === RULE || message.fatal === true)
        .map(
          (message) =>
            `${path.relative(ROOT, result.filePath)}:${String(message.line)} ${message.message}`,
        ),
    )
    expect(found).toEqual([])
    // Every shipped source file is read, so a narrowed glob cannot pass by reading nothing.
    expect(results.length).toBeGreaterThan(250)
  })

  it("flags a pattern that backtracks exponentially, so a clean result means something", async () => {
    const [result] = await getLinter().lintText("export const bad = /^(a+)+$/\n", {
      filePath: path.join(ROOT, "checks", "control.ts"),
    })
    expect(result?.messages.map((message) => message.ruleId)).toContain(RULE)
  })
})

describe("comparisons", { timeout: 300_000 }, () => {
  it("compares with === and !== everywhere in the shipped source", async () => {
    expect(await getFindings(STRICT)).toEqual([])
  })

  it("flags a loose comparison, so a clean result means something", async () => {
    const [result] = await getLinter().lintText(
      "export const loose = (a: unknown) => a == null\n",
      {
        filePath: path.join(ROOT, "checks", "control.ts"),
      },
    )
    expect(result?.messages.map((message) => message.ruleId)).toContain(STRICT)
  })
})
