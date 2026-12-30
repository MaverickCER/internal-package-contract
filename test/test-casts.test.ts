// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A cast that turns a whole value into `never`, `any` or `unknown as X` hides every type error in it, so a fixture
// that drifts from the type it stands for still compiles. A module load cast to a hand-written interface does the
// same for another module's names: a renamed export still compiles. Tests use typed builders, `@ts-expect-error` with
// a reason for deliberate bad input, and typed imports; the module-load casts that remain are listed with why.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const SKIPPED = new Set(["node_modules", "fixtures", "dist", ".git", "coverage", "reports"])
const TEMPS: string[] = []
afterAll(() => {
  for (const temp of TEMPS) rmSync(temp, { recursive: true, force: true })
})

/** The module-load casts that stay, keyed `file | operand`, with why each is safe. */
const MODULE_LOAD_CASTS = new Map([
  [
    'security/timing/scan.ts | (await import("typescript"))',
    "typescript's CommonJS default interop; typed by typescript's own declarations",
  ],
  [
    "test/api-contract.test.ts | import(/* @vite-ignore */ specifier)",
    "typed as `typeof import()` of the real module",
  ],
  [
    'test/dependency-floors.test.ts | createRequire(import.meta.url)("semver")',
    "semver ships no types; its own function names, cited in the test",
  ],
  [
    'test/logs-export.test.ts | createRequire(import.meta.url)("../package.json")',
    "package.json is data, not a module API",
  ],
  [
    'test/reexports.test.ts | createRequire(import.meta.url)("../package.json")',
    "package.json is data, not a module API",
  ],
  [
    "test/reexports.test.ts | (await import(/* @vite-ignore */ original))",
    "read as a plain record of export names, not called",
  ],
])

/** Every .ts, .mts and .cts source file under `dir`, declarations, fixtures and build output left out. */
function listSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (SKIPPED.has(name)) return []
    if (statSync(full).isDirectory()) return listSources(full)
    return /\.[cm]?ts$/u.test(name) && !/\.d\.[cm]?ts$/u.test(name) ? [full] : []
  })
}

/** Whether `expression`, past parentheses and `await`, loads a module: `import()`, `require()`, `createRequire()()`. */
function getIsModuleLoad(expression: ts.Expression): boolean {
  let inner = expression
  while (ts.isParenthesizedExpression(inner) || ts.isAwaitExpression(inner))
    inner = inner.expression
  if (!ts.isCallExpression(inner)) return false
  const callee = inner.expression
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true
  if (ts.isIdentifier(callee) && callee.text === "require") return true
  return (
    ts.isCallExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "createRequire"
  )
}

/** The casts in `root`: whole-value casts in test/ (`whole`) and module-load casts anywhere (`load`), as `file | operand`. */
function getCasts(root: string): { whole: string[]; load: string[] } {
  const whole: string[] = []
  const load: string[] = []
  for (const file of listSources(root)) {
    const relative = path.relative(root, file).split(path.sep).join("/")
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    )
    const visit = (node: ts.Node): void => {
      if (ts.isAsExpression(node) && !ts.isAsExpression(node.parent)) {
        let operand = node.expression
        const unknownAs =
          ts.isAsExpression(operand) && operand.type.kind === ts.SyntaxKind.UnknownKeyword
        if (ts.isAsExpression(operand) && unknownAs) operand = operand.expression
        const text = `${relative} | ${operand.getText(source).replace(/\s+/gu, " ")}`
        if (getIsModuleLoad(operand)) load.push(text)
        else if (relative.startsWith("test/")) {
          const kind = node.type.kind
          const erasing =
            kind === ts.SyntaxKind.NeverKeyword || kind === ts.SyntaxKind.AnyKeyword || unknownAs
          let outer: ts.Node = node
          while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent
          const parent = outer.parent
          const isArgument =
            (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
            (parent.arguments ?? []).some((argument) => argument === outer)
          let bare = operand
          while (ts.isParenthesizedExpression(bare)) bare = bare.expression
          const isLiteral = ts.isObjectLiteralExpression(bare) || ts.isArrayLiteralExpression(bare)
          if (erasing && (isArgument || isLiteral)) whole.push(text)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return { whole, load }
}

describe("casts that hide type errors", () => {
  const { whole, load } = getCasts(ROOT)

  it("has no whole-value cast in a test: a fixture is typed, or marks its deliberate error", () => {
    expect(whole).toEqual([])
  })

  it("casts a module load only where the list says why", () => {
    expect(load.sort()).toEqual([...MODULE_LOAD_CASTS.keys()].sort())
  })

  it("finds each kind it forbids (the check can fail)", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ipc-test-casts-"))
    TEMPS.push(root)
    mkdirSync(path.join(root, "test", "fixtures"), { recursive: true })
    writeFileSync(
      path.join(root, "test", "a.test.ts"),
      [
        "f({ a: 1 } as never)",
        "const b = [1] as any",
        "g(c as unknown as D)",
        "const e = h() as never",
        'const m = (await import("x")) as { n(): void }',
        'const r = createRequire(import.meta.url)("y") as Y',
        "",
      ].join("\n"),
    )
    writeFileSync(path.join(root, "test", "fixtures", "skip.ts"), "f({} as never)\n")
    writeFileSync(path.join(root, "test", "a.d.ts"), "declare const z: never\n")
    expect(getCasts(root)).toEqual({
      whole: ["test/a.test.ts | { a: 1 }", "test/a.test.ts | [1]", "test/a.test.ts | c"],
      load: [
        'test/a.test.ts | (await import("x"))',
        'test/a.test.ts | createRequire(import.meta.url)("y")',
      ],
    })
  })
})
