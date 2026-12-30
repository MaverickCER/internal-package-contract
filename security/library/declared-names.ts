// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `listDeclaredNames`: every property name a package's source declares or reads, for
 * `detectInheritedReads`. It reads the TypeScript syntax tree, not text patterns.
 */
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { getIsExcludedSourcePath } from "../../scripts/source-exclusions.mjs"

/** Names that `Object.prototype` owns, and the two every engine reads on any object. */
const SKIPPED = new Set([...Object.getOwnPropertyNames(Object.prototype), "then", "toJSON"])

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/u

// The folders the naming scan skips are skipped here too (scripts/source-exclusions.mjs); every other folder is read,
// dot-named ones such as `.generated/` included.
function getSourceFiles(dir: string, relative = ""): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${relative}${entry.name}${entry.isDirectory() ? "/" : ""}`
    if (getIsExcludedSourcePath(rel)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...getSourceFiles(full, rel))
    else if (
      SOURCE.test(entry.name) &&
      !entry.name.endsWith(".d.ts") &&
      !entry.name.endsWith(".d.mts")
    )
      out.push(full)
  }
  return out.sort()
}

/**
 * Collects the names from a source tree:
 *
 * - property and method declarations in types, interfaces and classes;
 * - object-literal keys and shorthand properties;
 * - destructured property names;
 * - names read with `.name`, `?.name` and `["name"]`.
 *
 * It drops the names `Object.prototype` owns, `then` and `toJSON`. Names built at run time are not found.
 * It loads the `typescript` package when called, so the package needs `typescript` as a dev dependency
 * (every package that uses the contract has it).
 *
 * @param srcDir - the package's source directory.
 * @returns the sorted, de-duplicated names.
 * @example
 * ```ts
 * const names = await listDeclaredNames(new URL("../src", import.meta.url).pathname)
 * ```
 */
export async function listDeclaredNames(srcDir: string): Promise<string[]> {
  const ts = (await import("typescript")).default
  const names = new Set<string>()
  const add = (name: string | undefined): void => {
    if (name !== undefined && name !== "" && !SKIPPED.has(name)) names.add(name)
  }
  const nameOf = (node: import("typescript").PropertyName | undefined): string | undefined => {
    if (node === undefined) return undefined
    if (
      ts.isIdentifier(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isNumericLiteral(node) ||
      ts.isPrivateIdentifier(node)
    )
      return node.text
    return undefined
  }
  const visit = (node: import("typescript").Node): void => {
    if (
      ts.isPropertySignature(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    )
      add(nameOf(node.name))
    else if (ts.isShorthandPropertyAssignment(node)) add(node.name.text)
    else if (ts.isBindingElement(node)) {
      if (node.propertyName !== undefined) add(nameOf(node.propertyName))
      else if (ts.isIdentifier(node.name) && ts.isObjectBindingPattern(node.parent))
        add(node.name.text)
    } else if (ts.isPropertyAccessExpression(node)) add(node.name.text)
    else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
      add(node.argumentExpression.text)
    ts.forEachChild(node, visit)
  }
  for (const file of getSourceFiles(srcDir)) {
    visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true))
  }
  return [...names].sort()
}
