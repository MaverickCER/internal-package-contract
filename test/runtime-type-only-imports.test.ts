// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The managed runtime files (runtime/*.ts) are copied into packages whose runtime install may not have
// @typescript-eslint/utils at all, so they may import its types but no value from it: the import is erased when
// the copy compiles, and the copy then loads without that package.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const RUNTIME_DIR = path.resolve(import.meta.dirname, "..", "runtime")
const FILES = readdirSync(RUNTIME_DIR).filter(
  (file) => file.endsWith(".ts") && !file.endsWith(".d.ts"),
)

/** Each import or re-export in `source` that brings in a value from @typescript-eslint/*, as `file: text`. */
function getValueImports(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  for (const statement of sf.statements) {
    const from =
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined
    if (from === undefined || !from.startsWith("@typescript-eslint/")) continue
    let value = false
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause
      if (clause === undefined)
        value = true // a side-effect import loads the module
      else if (!clause.isTypeOnly) {
        const bindings = clause.namedBindings
        value =
          clause.name !== undefined ||
          (bindings !== undefined && ts.isNamespaceImport(bindings)) ||
          (bindings !== undefined &&
            ts.isNamedImports(bindings) &&
            bindings.elements.some((element) => !element.isTypeOnly))
      }
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const clause = statement.exportClause
      value =
        clause === undefined ||
        !ts.isNamedExports(clause) ||
        clause.elements.some((element) => !element.isTypeOnly)
    }
    if (value) found.push(`${file}: ${statement.getText(sf)}`)
  }
  return found
}

describe("managed runtime files and @typescript-eslint/*", () => {
  it("has runtime files to read", () => {
    expect(FILES).toContain("no-node-fs.ts")
  })

  it("imports types only from @typescript-eslint/* in every managed runtime file", () => {
    const found = FILES.flatMap((file) =>
      getValueImports(file, readFileSync(path.join(RUNTIME_DIR, file), "utf8")),
    )
    expect(found).toEqual([])
  })

  it("tells a type-only import from a value import", () => {
    expect(
      getValueImports("a.ts", 'import type { TSESTree } from "@typescript-eslint/utils"\n'),
    ).toEqual([])
    expect(
      getValueImports("a.ts", 'import { type TSESLint } from "@typescript-eslint/utils"\n'),
    ).toEqual([])
    expect(
      getValueImports("a.ts", 'import { AST_NODE_TYPES } from "@typescript-eslint/utils"\n'),
    ).toHaveLength(1)
    expect(
      getValueImports("a.ts", 'import * as utils from "@typescript-eslint/utils"\n'),
    ).toHaveLength(1)
    expect(getValueImports("a.ts", 'import "@typescript-eslint/utils"\n')).toHaveLength(1)
    expect(
      getValueImports(
        "a.ts",
        'export { RuleCreator } from "@typescript-eslint/utils/eslint-utils"\n',
      ),
    ).toHaveLength(1)
    expect(getValueImports("a.ts", 'import { x } from "typescript"\n')).toEqual([])
  })
})
