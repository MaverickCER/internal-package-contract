// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Every key the standard reads from package.json "internal-package-contract" is one the CLI's key gate accepts
// (OPTION_KEYS), and the other way round. A key read but not listed makes the CLI refuse the setting that turns it on.
// The reads are found by parsing each source file with TypeScript, so every access form counts: `.key`, `["key"]`,
// with or without `?.`, through a variable that holds the block, by destructuring, and in a type literal.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { OPTION_KEYS } from "../scripts/contract-options.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The keys are found in the source text, so the test needs the text as it was written.
const ROOT = getSourceRoot(path.resolve(import.meta.dirname, ".."))
const BLOCK = "internal-package-contract"

/**
 * @param node - a property name or an element-access argument.
 * @returns its text when it is a plain identifier or string literal, else undefined.
 */
function getStaticName(node: ts.Node | undefined): string | undefined {
  if (node === undefined) return undefined
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text
  return undefined
}

/**
 * @param node - an expression.
 * @returns the key it reads from its object (`a.key`, `a?.key`, `a["key"]`), and that object.
 */
function getAccess(node: ts.Node): { key: string; object: ts.Expression } | undefined {
  if (ts.isPropertyAccessExpression(node)) return { key: node.name.text, object: node.expression }
  if (ts.isElementAccessExpression(node)) {
    const key = getStaticName(node.argumentExpression)
    return key === undefined ? undefined : { key, object: node.expression }
  }
  return undefined
}

/**
 * @param pattern - a destructuring pattern.
 * @returns the keys it takes.
 */
function getPatternKeys(pattern: ts.ObjectBindingPattern): string[] {
  return pattern.elements.flatMap((element) => {
    const key = getStaticName(
      element.propertyName ?? (ts.isIdentifier(element.name) ? element.name : undefined),
    )
    return key === undefined ? [] : [key]
  })
}

/**
 * @param file - a repository-relative path.
 * @param text - its source.
 * @returns every key of the block the file reads.
 */
export function findBlockKeys(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const keys: string[] = []
  /** Names of variables that hold the block. */
  const holders = new Set<string>()
  const getIsBlock = (node: ts.Expression): boolean => {
    let current: ts.Expression = node
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isAsExpression(current)
    )
      current = current.expression
    if (ts.isIdentifier(current)) return holders.has(current.text)
    return getAccess(current)?.key === BLOCK
  }
  // Two passes: the first finds the variables that hold the block, the second the keys read from it.
  const findHolders = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      if (getAccess(node.initializer)?.key === BLOCK) holders.add(node.name.text)
    }
    ts.forEachChild(node, findHolders)
  }
  const findKeys = (node: ts.Node): void => {
    const access = getAccess(node)
    if (access !== undefined && access.key !== BLOCK && getIsBlock(access.object))
      keys.push(access.key)
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined
    ) {
      if (getIsBlock(node.initializer)) keys.push(...getPatternKeys(node.name))
      // `const { "internal-package-contract": { a } } = manifest`
      for (const element of node.name.elements)
        if (
          getStaticName(element.propertyName) === BLOCK &&
          ts.isObjectBindingPattern(element.name)
        )
          keys.push(...getPatternKeys(element.name))
    }
    // A type literal that describes the block: `"internal-package-contract"?: { key?: ... }`.
    if (
      ts.isPropertySignature(node) &&
      getStaticName(node.name) === BLOCK &&
      node.type !== undefined &&
      ts.isTypeLiteralNode(node.type)
    )
      for (const member of node.type.members) {
        const key = getStaticName(member.name)
        if (key !== undefined) keys.push(key)
      }
    ts.forEachChild(node, findKeys)
  }
  findHolders(source)
  findKeys(source)
  return keys
}

/** @returns every .ts and .mjs source file under bin, checks, scripts and runtime, declarations left out. */
function listSources(): string[] {
  const files: string[] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(path.join(ROOT, folder), { withFileTypes: true })) {
      const rel = `${folder}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(?:mjs|ts)$/u.test(entry.name) && !/\.d\.m?ts$/u.test(entry.name)) files.push(rel)
    }
  }
  for (const folder of ["bin", "checks", "scripts", "runtime"]) walk(folder)
  return files
}

describe("findBlockKeys()", () => {
  it("finds a key in every access form", () => {
    const text = [
      'const a = manifest["internal-package-contract"].dotted',
      'const b = manifest?.["internal-package-contract"]?.["bracketed"]',
      'const c = manifest["internal-package-contract"]["plainBracket"]',
      'const options = manifest["internal-package-contract"]',
      "const d = options.throughVariable",
      'const e = options?.["throughVariableBracket"]',
      "const { destructured, other: renamed } = options",
      'const { "internal-package-contract": { nested } } = manifest',
      'type Manifest = { "internal-package-contract"?: { typed?: string } }',
      'const f = manifest["something-else"].ignored',
      "const g = unrelated.ignoredToo",
    ].join("\n")
    expect(findBlockKeys("a.ts", text).sort()).toEqual(
      [
        "bracketed",
        "destructured",
        "dotted",
        "nested",
        "other",
        "plainBracket",
        "throughVariable",
        "throughVariableBracket",
        "typed",
      ].sort(),
    )
  })
})

describe("the key gate and the keys the standard reads", () => {
  it("lists exactly the keys the source reads", () => {
    const read = new Set(
      listSources().flatMap((file) =>
        findBlockKeys(file, readFileSync(path.join(ROOT, file), "utf8")),
      ),
    )
    expect([...read].sort()).toEqual([...OPTION_KEYS].sort())
  })
})
