import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createSourceRulesCheck } from "../checks/source-rules.js"
import { scanSource } from "../scripts/source-rules-scan.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const ROOT = path.resolve(import.meta.dirname, "..")
let dir: string
beforeEach(() => {
  // Inside the repository, so TypeScript finds the Node types the way an installed package does.
  mkdirSync(path.join(ROOT, "reports"), { recursive: true })
  dir = mkdtempSync(path.join(ROOT, "reports", "source-rules-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (name: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  writeFileSync(path.join(dir, name), text)
}
const writeTsconfig = (): void =>
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: { strict: true, module: "nodenext", target: "es2024", types: [] },
      include: ["src"],
    }),
  )
/** The findings, each as `<file>:<line> <rule>`. */
const getFindings = async (): Promise<string[]> => {
  const scan = await scanSource(dir)
  if (scan.state !== "checked") throw new Error("not checked")
  return scan.problems.map((problem) => String(/^\S+ \[[^\]]+\]/u.exec(problem)?.[0]))
}

describe("scanSource()", { timeout: 120_000 }, () => {
  it("reads nothing without a src/ folder", async () => {
    expect(await scanSource(dir)).toEqual({ state: "none" })
  })

  it("applies the rules that need no types to every kind of source file, whatever the package's config says", async () => {
    write("eslint.config.js", "export default []\n")
    for (const ext of ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])
      write(`src/deep/a.${ext}`, 'fetch("x")\n')
    const scan = await scanSource(dir)
    expect(scan).toMatchObject({ state: "checked", files: 8, typed: false, excused: 0 })
    expect(await getFindings()).toHaveLength(8)
  })

  it("leaves out declarations, tests, stories and fixtures", async () => {
    for (const name of [
      "a.d.ts",
      "a.test.ts",
      "a.spec.tsx",
      "a.stories.ts",
      "__tests__/a.ts",
      "fixtures/a.ts",
      "node_modules/x/a.js",
    ])
      write(`src/${name}`, 'fetch("x")\n')
    expect(await scanSource(dir)).toMatchObject({ files: 0, problems: [] })
  })

  it("reports each rule with its file, line and message", async () => {
    write(
      "src/a.js",
      [
        'import { createHash } from "node:crypto"',
        'createHash("md5")',
        'import docs from "p/documentation"',
        "[1].map((x) => { x })",
        "export const loose = docs == 1",
        "export const fine = docs == null",
        'export const text = "${docs}"',
      ].join("\n"),
    )
    expect(await getFindings()).toEqual([
      "src/a.js:2 [ipc/no-weak-hash]",
      "src/a.js:3 [ipc/no-documentation-import]",
      "src/a.js:4 [array-callback-return]",
      "src/a.js:5 [eqeqeq]",
      "src/a.js:7 [no-template-curly-in-string]",
    ])
    const scan = await scanSource(dir)
    expect(scan).toMatchObject({
      problems: expect.arrayContaining([
        "src/a.js:5 [eqeqeq] Expected '===' and instead saw '=='.",
      ]) as unknown,
    })
  })

  it("applies the rules that read types once there is a tsconfig", async () => {
    write(
      "src/a.ts",
      [
        "declare function save(): Promise<number>",
        'type Kind = "a" | "b"',
        "export function run(kind: Kind): number {",
        "  save()",
        "  if (save()) return 1",
        "  switch (kind) {",
        '    case "a":',
        "      return 1",
        "  }",
        "  return [3, 10].sort()[0] ?? 0",
        "}",
        "export async function load(): Promise<number> {",
        "  try {",
        "    return save()",
        "  } catch {",
        "    return 0",
        "  }",
        "}",
        "export const meant = (): void => void save()",
      ].join("\n"),
    )
    expect(await getFindings()).toEqual([])
    writeTsconfig()
    expect(await getFindings()).toEqual([
      "src/a.ts:4 [@typescript-eslint/no-floating-promises]",
      "src/a.ts:5 [@typescript-eslint/no-misused-promises]",
      "src/a.ts:6 [@typescript-eslint/switch-exhaustiveness-check]",
      "src/a.ts:10 [@typescript-eslint/require-array-sort-compare]",
      "src/a.ts:14 [@typescript-eslint/return-await]",
    ])
    expect(await scanSource(dir)).toMatchObject({ typed: true })
  })

  it("counts a finding a comment excuses, and ignores a comment about a rule of the package's own", async () => {
    write(
      "src/a.js",
      [
        "/* eslint-disable ipc/no-network -- the HTTP adapter */",
        'fetch("x")',
        "// eslint-disable-next-line own/rule -- a rule this config does not know",
        "export const a = 1",
      ].join("\n"),
    )
    expect(await scanSource(dir)).toEqual({
      state: "checked",
      files: 1,
      typed: false,
      excused: 1,
      problems: [],
    })
  })

  // The package's own config may turn on a rule this one leaves out, so a comment that excuses it is not a finding here.
  it("does not report a disable comment that excuses nothing under these rules", async () => {
    write("src/a.js", "// eslint-disable-next-line no-console -- printed\nexport const a = 1\n")
    expect(await scanSource(dir)).toEqual({
      state: "checked",
      files: 1,
      typed: false,
      excused: 0,
      problems: [],
    })
  })

  it("reports a comment that sets a rule", async () => {
    write("src/a.js", '/* eslint ipc/no-network: "off" */\nfetch("x")\n')
    expect(await getFindings()).toEqual(["src/a.js:1 [eslint-comments/no-use]"])
  })

  it("reports a file it cannot read, and one no tsconfig includes", async () => {
    write("src/a.js", "const = 1\n")
    expect(await getFindings()).toEqual(["src/a.js:1 [unreadable]"])
    rmSync(path.join(dir, "src/a.js"))
    writeTsconfig()
    write("tsconfig.json", JSON.stringify({ include: ["other"], files: [] }))
    write("src/b.ts", "export const b = 1\n")
    expect(await getFindings()).toEqual(["src/b.ts:1 [unreadable]"])
  })
})

describe("SourceRules", () => {
  const judge = (value: object) =>
    createSourceRulesCheck().policy(makeContext(makeJsonResult({ ok: true, ...value })))
  const checked = { state: "checked", files: 2, typed: true, excused: 1, problems: [] }

  it("runs its script and reads what it prints", async () => {
    const check = createSourceRulesCheck()
    expect(check.run).toEqual(["node", expect.stringMatching(/check-source-rules\.mjs$/u)])
    expect(check.output).toEqual({ format: "json" })
    const result = await check.policy(makeContext(makeResult({ stdout: "no" })))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toMatch(/^SourceRules: output could not be parsed/u)
  })

  it("fails, and names its script, when the script did not finish", async () => {
    const stopped = makeContext(makeResult({ status: "timed_out" }))
    expect(await createSourceRulesCheck().policy(stopped)).toEqual({
      outcome: "fail",
      rationale: "check-source-rules did not run to completion (status: timed_out).",
    })
  })

  it("passes clean source, and says when the rules that read types did not run", async () => {
    expect(await judge(checked)).toEqual({
      outcome: "pass",
      rationale: "SourceRules: 2 file(s) in src/ pass, with 1 finding(s) excused by a comment.",
    })
    expect((await judge({ ...checked, typed: false })).rationale).toBe(
      "SourceRules: 2 file(s) in src/ pass, with 1 finding(s) excused by a comment. The rules that read types did not run: there is no tsconfig.json.",
    )
  })

  it("passes a package with no src/, and says so", async () => {
    expect(await judge({ state: "none" })).toEqual({
      outcome: "pass",
      rationale: "SourceRules: this package has no src/ folder, so no file was read.",
    })
  })

  it("fails on a src/ with nothing to read, on a finding and on a scan that stopped", async () => {
    expect(await judge({ ...checked, files: 0 })).toEqual({
      outcome: "fail",
      rationale:
        "SourceRules: read 0 files, so no rule was checked. src/ holds no JavaScript or TypeScript source; add it, or remove the folder.",
    })
    expect(await judge({ ...checked, problems: ["src/a.ts:1 [x] y", "src/b.ts:2 [x] z"] })).toEqual(
      {
        outcome: "fail",
        rationale:
          "SourceRules: 2 finding(s) in src/. Fix each, or give the reason it is right in an eslint-disable comment there:\n- src/a.ts:1 [x] y\n- src/b.ts:2 [x] z",
      },
    )
    expect(await judge({ ok: false, error: "it broke." })).toEqual({
      outcome: "fail",
      rationale: "SourceRules: it broke. Fix that, then run the check again.",
    })
  })
})
