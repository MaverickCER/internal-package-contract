// A command's io names its functions by what they do: `writeOut` and `writeError` (docs/naming.md). The scripts are
// JavaScript that no type check reads, so this test reads every file in bin/, scripts/ and test/ for the old
// `out`/`err` functions: an `io.out(` or `io.err(` call, a function-typed `out`/`err` member in a type, and an
// `out`/`err` function in an object literal. An `out` that holds an array or a stream is not a function and stays.
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const OLD = new Set(["out", "err"])

const listFiles = (folder: string, found: string[] = []): string[] => {
  for (const name of readdirSync(path.join(ROOT, folder))) {
    const relative = `${folder}/${name}`
    if (name === "fixtures" || name === "node_modules") continue
    if (statSync(path.join(ROOT, relative)).isDirectory()) listFiles(relative, found)
    else if (/\.(?:m?ts|mjs|cjs|js)$/u.test(name)) found.push(relative)
  }
  return found.sort()
}

/**
 * Each old io function name in a file.
 * @param file - The path to report.
 * @param source - The file's text.
 * @returns One `file:line name (where)` line per site.
 */
function findOldIoNames(file: string, source: string): string[] {
  const kind = /\.m?ts$/u.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const found: string[] = []
  const report = (name: ts.Identifier, where: string): void => {
    const line = parsed.getLineAndCharacterOfPosition(name.getStart(parsed)).line + 1
    found.push(`${file}:${String(line)} ${name.text} (${where})`)
  }
  const getIsFunction = (node: ts.Node): boolean =>
    ts.isArrowFunction(node) || ts.isFunctionExpression(node)
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "io" &&
      ts.isIdentifier(node.expression.name) &&
      OLD.has(node.expression.name.text)
    ) {
      report(node.expression.name, "call")
    } else if (
      (ts.isPropertySignature(node) &&
        node.type !== undefined &&
        ts.isFunctionTypeNode(node.type)) ||
      ts.isMethodSignature(node)
    ) {
      if (ts.isIdentifier(node.name) && OLD.has(node.name.text)) report(node.name, "type member")
    } else if (
      (ts.isPropertyAssignment(node) && getIsFunction(node.initializer)) ||
      (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent))
    ) {
      if (ts.isIdentifier(node.name) && OLD.has(node.name.text)) report(node.name, "object literal")
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return found
}

describe("findOldIoNames", () => {
  it("finds an io.out( call, a function-typed out member and an err function in an object literal", () => {
    const source = [
      'io.out("x")',
      "type Io = { out: (text: string) => void; err(text: string): void }",
      "const io = { err: (text) => text, out: [] }",
      "const sink = { out: process.stdout }",
    ].join("\n")
    expect(findOldIoNames("x.mjs", source)).toEqual([
      "x.mjs:1 out (call)",
      "x.mjs:2 out (type member)",
      "x.mjs:2 err (type member)",
      "x.mjs:3 err (object literal)",
    ])
  })
})

describe("this repository's command io", () => {
  it("calls its functions writeOut and writeError everywhere in bin/, scripts/ and test/", () => {
    const files = ["bin", "scripts", "test"].flatMap((folder) => listFiles(folder))
    expect(files).toContain("scripts/doctor/run.mjs")
    const found = files.flatMap((file) =>
      findOldIoNames(file, readFileSync(path.join(ROOT, file), "utf8")),
    )
    expect(found, found.join("\n")).toEqual([])
  })
})
