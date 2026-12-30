import path from "node:path"
import { ESLint, type Linter } from "eslint"
import { describe, expect, it } from "vitest"
import baseline from "../eslint.config.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const ESLINT = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: baseline as Linter.Config[],
})

/** The rules that report `code` linted as `file`. */
async function getRules(code: string, file = "src/a.js"): Promise<string[]> {
  const [result] = await ESLINT.lintText(code, { filePath: path.join(ROOT, file) })
  return (result?.messages ?? []).map((message) => String(message.ruleId))
}

/** One mistake for each rule. */
const MISTAKES = [
  ["array-callback-return", "export const a = [1].map((x) => { x.y() })"],
  ["default-case-last", "switch (process.pid) { default: process.exit(); break; case 1: }"],
  ["eqeqeq", "export const a = process.pid == 1"],
  ["no-constructor-return", "export class A { constructor() { return {} } }"],
  ["no-implied-eval", 'setTimeout("run()", 1)'],
  ["no-self-compare", "export const a = process.pid === process.pid"],
  ["no-template-curly-in-string", 'export const a = "${b}"'],
  ["no-unmodified-loop-condition", "let a = 1; while (a < 5) process.exit()"],
  ["no-unreachable-loop", "for (const a of [1]) { process.exit(a); break }"],
  ["no-unsafe-optional-chaining", "export const a = process.x?.y + 1"],
]

describe("the baseline's rules for plain mistakes", () => {
  it.each(MISTAKES)("%s reports %s in src/", async (rule, code) => {
    expect(await getRules(code)).toContain(rule)
    expect(await getRules(code, "src/deep/a.tsx")).toContain(rule)
  })

  it.each(MISTAKES)("%s is not turned on outside src/", async (rule, code) => {
    expect(await getRules(code, "scripts/a.js")).not.toContain(rule)
  })

  it("allows == null, the one loose comparison that means what it says", async () => {
    expect(await getRules("export const a = process.x == null")).toEqual([])
  })

  it("refuses a comment that sets a rule, and allows the ones that disable one with a reason", async () => {
    expect(
      await getRules('/* eslint eqeqeq: "off" -- the reason is given here */', "test/a.js"),
    ).toEqual(["eslint-comments/no-use"])
    const code = [
      "/* global one -- the reason is given here */",
      "/* globals two -- the reason is given here */",
      "/* exported three -- the reason is given here */",
      "// eslint-disable-next-line eqeqeq -- the reason is given here",
      "export const a = process.pid == one",
      "export const b = process.pid == two // eslint-disable-line eqeqeq -- the reason is given here",
      "/* eslint-disable eqeqeq -- the reason is given here */",
      "export const c = process.pid == 3",
      "/* eslint-enable eqeqeq -- the rule applies again */",
    ].join("\n")
    expect(await getRules(code)).toEqual([])
  })
})
