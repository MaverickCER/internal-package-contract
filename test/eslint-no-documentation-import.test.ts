import path from "node:path"
import { ESLint, type Linter } from "eslint"
import { describe, expect, it } from "vitest"
import baseline from "../eslint.config.mjs"
import {
  DOCUMENTATION_SUBPATHS,
  getIsDocumentationSpecifier,
} from "../scripts/eslint/no-documentation-import.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const ESLINT = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: baseline as Linter.Config[],
})

/** The `ipc/no-documentation-import` findings for `code` linted as `file`, each as `"<line>:<name>"`. */
async function getFindings(code: string, file = "src/a.ts"): Promise<string[]> {
  const [result] = await ESLINT.lintText(code, { filePath: path.join(ROOT, file) })
  const fatal = result?.messages.filter((m) => m.fatal) ?? []
  expect(fatal, JSON.stringify(fatal)).toEqual([])
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === "ipc/no-documentation-import")
    .map((m) => `${String(m.line)}:${/`([^`]+)`/u.exec(m.message)?.[1] ?? ""}`)
}

describe("getIsDocumentationSpecifier()", () => {
  it("names the two documentation subpaths", () => {
    expect([...DOCUMENTATION_SUBPATHS]).toEqual(["documentation", "documentation.json"])
  })

  it("matches a package's documentation subpath, scoped or not, and the manifest by file name", () => {
    for (const yes of [
      "data-cap/documentation",
      "data-cap/documentation.json",
      "@acme/shared/documentation",
      "@acme/shared/documentation.json",
      "./documentation.json",
      "../../dist/documentation.json",
      "/abs/documentation.json",
      "data-cap/documentation.json?raw",
      "data-cap/documentation?url",
      "./documentation.json#hash",
      "../dist/documentation.json?import&raw",
    ])
      expect(getIsDocumentationSpecifier(yes), yes).toBe(true)
  })

  it("leaves other subpaths, packages named like it and other relative files alone", () => {
    for (const no of [
      "documentation",
      "@scope/documentation",
      "data-cap",
      "data-cap/documentation/extra",
      "data-cap/docs",
      "data-cap/documentation.js",
      "./documentation",
      "./documentation.ts",
      "./my-documentation.json.ts",
      "node:documentation",
      "node:fs/documentation",
      "pkg/docu/mentation",
    ])
      expect(getIsDocumentationSpecifier(no), no).toBe(false)
  })
})

describe("the baseline's ipc/no-documentation-import rule", () => {
  it("reports every way of loading a documentation export in library source", async () => {
    const code = [
      'import docs from "data-cap/documentation.json"',
      'export { find } from "@acme/shared/documentation"',
      'export * from "data-cap/documentation"',
      'const later = import("data-cap/documentation")',
      'const manifest = require("../dist/documentation.json")',
      "export { docs, later, manifest }",
    ].join("\n")
    expect(await getFindings(code)).toEqual([
      "1:data-cap/documentation.json",
      "2:@acme/shared/documentation",
      "3:data-cap/documentation",
      "4:data-cap/documentation",
      "5:../dist/documentation.json",
    ])
  })

  it("reports a template literal with no substitution, which is a fixed specifier", async () => {
    const code = [
      "const later = import(`data-cap/documentation`)",
      "const manifest = require(`./documentation.json`)",
      "const dynamic = import(`data-cap/${String(Date.now())}`)",
      "export { later, manifest, dynamic }",
    ].join("\n")
    expect(await getFindings(code)).toEqual(["1:data-cap/documentation", "2:./documentation.json"])
  })

  it("reads the name through a constant and the loader through createRequire", async () => {
    const code = [
      'const name = "data-cap/documentation"',
      "export const later = import(name)",
      "const load = createRequire(import.meta.url)",
      'export const now = load("data-cap/documentation.json")',
    ].join("\n")
    expect(await getFindings(code)).toEqual([
      "2:data-cap/documentation",
      "4:data-cap/documentation.json",
    ])
  })

  it("allows a type-only import and a dynamic specifier", async () => {
    const code = [
      'import type { Manifest } from "data-cap/documentation"',
      'export type { Entry } from "data-cap/documentation"',
      'export type * from "data-cap/documentation"',
      'const named = load("data-cap/documentation")',
      "export { named }",
      "const name = String(Date.now())",
      "const loaded = import(name)",
      "export type { Manifest }",
      "export { loaded }",
    ].join("\n")
    expect(await getFindings(code)).toEqual([])
  })

  it("applies to src only: tests and scripts may read the documentation", async () => {
    const code = 'import docs from "data-cap/documentation.json"\nexport { docs }'
    expect(await getFindings(code, "test/a.test.ts")).toEqual([])
    expect(await getFindings(code, "scripts/a.mjs")).toEqual([])
  })
})
