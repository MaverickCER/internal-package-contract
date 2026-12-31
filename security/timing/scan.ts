// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `scanTimingCompares`: a source scan for ordinary comparisons of secret values.
 *
 * It reads the TypeScript or JavaScript files under a directory with the TypeScript compiler API (an AST, not a
 * pattern match on text) and flags `===`, `==`, `!==` and `!=` where either side is named or declared as a
 * secret. The naming rule is a lint heuristic and not a standard, so a flagged line may be a false positive. An
 * accepted one carries a `timing-ok: <reason>` comment on the same line, or alone on the line above.
 */
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import type { Case, CaseResult } from "../types.js"

/** One flagged comparison. */
export interface TimingFinding {
  /** The file, relative to the scanned directory. */
  readonly file: string
  /** The 1-based line. */
  readonly line: number
  /** The 1-based column. */
  readonly column: number
  /** The comparison's source text. */
  readonly text: string
  /** Why it was flagged. */
  readonly reason: string
  /** What to do. */
  readonly fix: string
}

type TypeScript = typeof import("typescript")
type Node = import("typescript").Node

const SECRET_WORDS = new Set([
  "secret",
  "token",
  "signature",
  "sig",
  "code",
  "otp",
  "hash",
  "mac",
  "hmac",
  "digest",
  "password",
  "passwd",
  "pwd",
  "apikey",
])
const NEUTRAL_LAST = new Set([
  "length",
  "len",
  "size",
  "count",
  "index",
  "idx",
  "type",
  "kind",
  "name",
  "id",
  "ttl",
  "expiry",
  "expires",
  "at",
  "limit",
  "max",
  "min",
  "algorithm",
  "alg",
  "version",
  "format",
  "status",
  "enabled",
  "ok",
  "present",
  "exists",
  "label",
  "prefix",
])
const NEUTRAL_BEFORE_CODE = new Set([
  "status",
  "error",
  "exit",
  "http",
  "char",
  "country",
  "language",
  "lang",
  "color",
  "response",
  "reason",
])
const WRAPPERS = new Set([
  "toString",
  "toLowerCase",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimStart",
  "normalize",
  "valueOf",
])
const FIX =
  "Compare with a constant-time function: crypto.timingSafeEqual on two Buffers of equal length (check the lengths first, which may leak only the length), or compare keyed HMAC digests of both sides. Add a `timing-ok: <reason>` comment only when the value is not secret."

function getWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .split(/[^A-Za-z0-9]+/u)
    .filter((w) => w !== "")
    .map((w) => w.toLowerCase())
}

/**
 * @param name - an identifier, property or type name.
 * @returns the secret word it matches, or `undefined`. Matches whole camelCase, snake_case and kebab-case parts, in
 *   singular or plural, and `api` followed by `key`. Names that end in a neutral word, such as `tokenType`, do not match.
 * @example
 * ```ts
 * findSecretWord("sessionToken") // "token"
 * findSecretWord("tokenType") // undefined
 * ```
 */
export function findSecretWord(name: string): string | undefined {
  const parts = getWords(name)
  const last = parts[parts.length - 1]
  if (last !== undefined && NEUTRAL_LAST.has(last) && parts.length > 1) return undefined
  for (const [index, part] of parts.entries()) {
    const hit = [part, part.replace(/s$/u, ""), part.replace(/es$/u, "")].find((candidate) =>
      SECRET_WORDS.has(candidate),
    )
    if (hit === undefined) {
      if (part === "api" && parts[index + 1] === "key") return "api key"
      continue
    }
    if (hit === "code" && NEUTRAL_BEFORE_CODE.has(parts[index - 1] ?? "")) continue
    return hit
  }
  return undefined
}

function getIsNeutralSide(ts: TypeScript, node: Node): boolean {
  const n = unwrap(ts, node)
  if (
    ts.isNumericLiteral(n) ||
    n.kind === ts.SyntaxKind.TrueKeyword ||
    n.kind === ts.SyntaxKind.FalseKeyword ||
    n.kind === ts.SyntaxKind.NullKeyword
  )
    return true
  if (ts.isIdentifier(n) && n.text === "undefined") return true
  if (ts.isTypeOfExpression(n)) return true
  if (ts.isStringLiteral(n) && n.text === "") return true
  if (ts.isNoSubstitutionTemplateLiteral(n) && n.text === "") return true
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return true
  if (ts.isPropertyAccessExpression(n) && ["length", "byteLength", "size"].includes(n.name.text))
    return true
  return false
}

function unwrap(ts: TypeScript, node: Node): Node {
  let n = node
  for (;;) {
    if (
      ts.isParenthesizedExpression(n) ||
      ts.isNonNullExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isSatisfiesExpression(n) ||
      ts.isTypeAssertionExpression(n)
    )
      n = n.expression
    else if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      WRAPPERS.has(n.expression.name.text)
    )
      n = n.expression.expression
    else return n
  }
}

function nameOf(ts: TypeScript, node: Node): string | undefined {
  const n = unwrap(ts, node)
  if (ts.isIdentifier(n)) return n.text
  if (ts.isPropertyAccessExpression(n)) return n.name.text
  if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression))
    return n.argumentExpression.text
  if (ts.isCallExpression(n)) {
    const callee = unwrap(ts, n.expression)
    if (ts.isIdentifier(callee)) return callee.text
    if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  }
  return undefined
}

/**
 * Scans one source text.
 *
 * @param fileName - the name to report, and whose extension picks TS or JS parsing.
 * @param text - the source.
 * @returns the flagged comparisons of this file.
 * @example
 * ```ts
 * await findTimingComparesInSource("a.ts", "if (token === expected) {}") // one finding
 * ```
 */
export async function findTimingComparesInSource(
  fileName: string,
  text: string,
): Promise<TimingFinding[]> {
  const loaded = (await import("typescript")) as unknown as { default?: TypeScript } & TypeScript
  const ts: TypeScript = loaded.default ?? loaded
  const kind = /\.(?:[cm]?js|jsx)$/u.test(fileName)
    ? ts.ScriptKind.JS
    : /\.tsx$/u.test(fileName)
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind)
  const lines = text.split(/\r?\n/u)
  const declared = new Map<string, string>()
  const note = (nameNode: Node | undefined, type: Node | undefined): void => {
    if (
      nameNode !== undefined &&
      type !== undefined &&
      (ts.isIdentifier(nameNode) || ts.isStringLiteralLike(nameNode)) &&
      !declared.has(nameNode.text)
    )
      declared.set(nameNode.text, type.getText(sf))
  }
  const collect = (node: Node): void => {
    if (
      ts.isParameter(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertySignature(node)
    )
      note(node.name, node.type)
    ts.forEachChild(node, collect)
  }
  collect(sf)

  const operators = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
  ])
  const findings: TimingFinding[] = []
  const getReasonFor = (side: Node): string | undefined => {
    const name = nameOf(ts, side)
    if (name === undefined) return undefined
    const byName = findSecretWord(name)
    if (byName !== undefined) return `"${name}" is named like a secret (${byName})`
    const type = declared.get(name)
    if (type !== undefined) {
      const byType = type
        .split(/[^A-Za-z0-9_]+/u)
        .map((t) => findSecretWord(t))
        .find((w) => w !== undefined)
      if (byType !== undefined) return `"${name}" is declared as ${type} (${byType})`
    }
    return undefined
  }
  const visit = (node: Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      operators.has(node.operatorToken.kind) &&
      !getIsNeutralSide(ts, node.left) &&
      !getIsNeutralSide(ts, node.right)
    ) {
      const reason = getReasonFor(node.left) ?? getReasonFor(node.right)
      if (reason !== undefined) {
        const at = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        const accepted = /timing-ok:\s*\S.{8,}/u
        const above = lines[at.line - 1] ?? ""
        if (
          !accepted.test(lines[at.line] ?? "") &&
          !(/^\s*\/\//u.test(above) && accepted.test(above))
        )
          findings.push({
            file: fileName,
            line: at.line + 1,
            column: at.character + 1,
            text: node.getText(sf).slice(0, 120),
            reason,
            fix: FIX,
          })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return findings
}

/**
 * Scans every `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs` file under a directory, skipping
 * `node_modules` and `.d.ts` files.
 *
 * @param srcDir - the directory to scan.
 * @returns the flagged comparisons, with paths relative to `srcDir`.
 * @example
 * ```ts
 * const findings = await findTimingCompares("src")
 * ```
 */
export async function findTimingCompares(srcDir: string): Promise<TimingFinding[]> {
  const entries = (await readdir(srcDir, { recursive: true })).map(String).sort()
  const findings: TimingFinding[] = []
  for (const entry of entries) {
    const parts = entry.split(path.sep)
    if (
      parts.includes("node_modules") ||
      !/\.(?:[cm]?[jt]s|[jt]sx)$/u.test(entry) ||
      entry.endsWith(".d.ts")
    )
      continue
    const text = await readFile(path.join(srcDir, entry), "utf8").catch(() => undefined)
    if (text === undefined) continue
    for (const finding of await findTimingComparesInSource(entry, text)) findings.push(finding)
  }
  return findings
}

/**
 * The gate for timing-safe comparison: one case that fails when {@link findTimingCompares} flags anything.
 *
 * @param srcDir - the directory with the package's source.
 * @returns the case `timing-safe-compare/source-scan`.
 * @example
 * ```ts
 * const cases = scanTimingCompares("src")
 * ```
 */
export function scanTimingCompares(srcDir: string): Case[] {
  return [
    {
      id: "timing-safe-compare/source-scan",
      category: "timing-safe-compare",
      sources: [
        "ASVS v5.0.0 11.2.4",
        "CWE-208",
        "none: the rule that a name like token or signature marks a secret is a lint heuristic (JUDGEMENT); no first-party text states it",
      ],
      async run(): Promise<CaseResult> {
        try {
          const findings = await findTimingCompares(srcDir)
          if (findings.length === 0) return { ok: true }
          const shown = findings
            .slice(0, 10)
            .map((f) => `${f.file}:${String(f.line)} ${f.text} (${f.reason})`)
          return {
            ok: false,
            observed: `${String(findings.length)} comparison(s) of secret-like values with an ordinary operator: ${shown.join("; ")}${findings.length > 10 ? "; …" : ""}`,
            fix: FIX,
          }
        } catch (error) {
          return {
            ok: false,
            observed: `The scan could not run: ${error instanceof Error ? error.message : String(error)}`,
            fix: "Pass the directory that holds the package's source, and make sure typescript is installed.",
          }
        }
      },
    },
  ]
}
