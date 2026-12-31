import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..", "reexports")

/** Every statement of a file that is not an `export ... from "..."`. Comments are not statements. */
function getNonReexports(text: string): string[] {
  const source = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true)
  return source.statements
    .filter(
      (statement) =>
        !(ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined),
    )
    .map((statement) => statement.getText(source))
}

const FILES = ["env-cap", "data-cap"].flatMap((dir) =>
  readdirSync(path.join(ROOT, dir)).map((name) => path.join(dir, name)),
)

describe("reexports/env-cap and reexports/data-cap", () => {
  it("holds files", () => {
    expect(FILES.length).toBeGreaterThan(10)
  })

  it.each(FILES)("%s holds export-from statements and comments only", (file) => {
    const text = readFileSync(path.join(ROOT, file), "utf8")
    expect(
      getNonReexports(text),
      `${file}: keep only \`export ... from\` lines and comments`,
    ).toEqual([])
    expect(text).toMatch(/export (\*|\{|type)/)
  })

  it("finds a statement that is not a re-export", () => {
    expect(
      getNonReexports('// c\nexport * from "a"\nexport const x = 1\nimport y from "b"\n'),
    ).toEqual(["export const x = 1", 'import y from "b"'])
  })
})
