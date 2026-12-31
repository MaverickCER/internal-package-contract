// A test, or a hook, that starts a process, reads the whole repository or runs the TypeScript compiler takes as long as
// the machine lets it, so a short budget fails it on a loaded runner even though nothing is wrong. Which tests do that
// is not something syntax can tell, so every test gets the headroom: the default config's testTimeout and hookTimeout
// are at least 120 s, and no timeout written in a test file lowers that. The check reads the timeout of every test,
// suite and hook call, every testTimeout or hookTimeout a test file sets, and the timeout option of every
// node:child_process call. A timeout that a helper passes on to a process is not one it sees.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "../..")

/** The least timeout, in milliseconds, the default config or a test file may give a test, a hook or a process. */
const FLOOR_MS = 120_000

/** A floor on the test files the walk finds, so a broken walk fails instead of passing with nothing to check. */
const MIN_FILES = 380

const CHILD_PROCESS_MODULES = new Set(["node:child_process", "child_process"])
const TIMED_CALLS = new Set(["it", "test", "describe", "suite"])
const HOOK_CALLS = new Set(["beforeAll", "beforeEach", "afterAll", "afterEach"])
const CONFIG_KEYS = ["testTimeout", "hookTimeout"] as const
const SET_CONFIG_KEYS = new Set<string>(CONFIG_KEYS)

/** Every file under `dir` whose name ends with `suffix`, skipping node_modules. */
function listFiles(dir: string, suffix: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...listFiles(full, suffix))
    else if (entry.name.endsWith(suffix)) found.push(full)
  }
  return found.sort()
}

/** The constants a file declares at its top level, by name. */
function readConstants(source: ts.SourceFile): Map<string, ts.Expression> {
  const constants = new Map<string, ts.Expression>()
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
        constants.set(declaration.name.text, declaration.initializer)
      }
    }
  }
  return constants
}

/** The number an expression spells: a literal, a product of literals or a top-level constant; NaN when it cannot. */
function readNumber(
  node: ts.Expression,
  constants: ReadonlyMap<string, ts.Expression>,
  depth = 0,
): number {
  if (ts.isNumericLiteral(node)) return Number(node.text.replaceAll("_", ""))
  if (ts.isParenthesizedExpression(node)) return readNumber(node.expression, constants, depth)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
    return readNumber(node.left, constants, depth) * readNumber(node.right, constants, depth)
  }
  const constant = ts.isIdentifier(node) ? constants.get(node.text) : undefined
  return constant !== undefined && depth < 8
    ? readNumber(constant, constants, depth + 1)
    : Number.NaN
}

/** The name a call is made through: `it` for `it.each(table)(...)`, `describe` for `describe.skipIf(...)`. */
function getRootName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node))
    return getRootName(node.expression)
  return undefined
}

/** The `timeout` property of an options object, if it has one. */
function getTimeoutProperty(node: ts.Expression): ts.PropertyAssignment | undefined {
  if (!ts.isObjectLiteralExpression(node)) return undefined
  return node.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) && property.name.getText() === "timeout",
  )
}

/** Whether a call's callee is a node:child_process function the file imports. */
function getIsProcessCall(
  node: ts.CallExpression,
  names: ReadonlySet<string>,
  spaces: ReadonlySet<string>,
): boolean {
  const callee = node.expression
  if (ts.isIdentifier(callee)) return names.has(callee.text)
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    spaces.has(callee.expression.text)
  )
}

/** The problems in one test file: each timeout it writes that is under the floor or that this check cannot read. */
function findFileProblems(file: string, root: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
  const constants = readConstants(source)
  const processNames = new Set<string>()
  const processSpaces = new Set<string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    if (!CHILD_PROCESS_MODULES.has(statement.moduleSpecifier.text)) continue
    const clause = statement.importClause
    const bindings = clause?.namedBindings
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) processNames.add(element.name.text)
    }
    if (bindings !== undefined && ts.isNamespaceImport(bindings))
      processSpaces.add(bindings.name.text)
    if (clause?.name !== undefined) processSpaces.add(clause.name.text)
  }
  const relative = path.relative(root, file).split(path.sep).join("/")
  const problems: string[] = []
  const check = (node: ts.Node, what: string, value: number) => {
    if (value >= FLOOR_MS) return
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1
    const has = Number.isNaN(value)
      ? "a timeout this check cannot read"
      : `a timeout of ${value} ms`
    problems.push(`${relative}:${line} ${what} has ${has}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = getRootName(node.expression) ?? ""
      const isInner = ts.isCallExpression(node.parent) && node.parent.expression === node
      if (TIMED_CALLS.has(name) && !isInner) {
        // vitest takes (title, options, body) or (title, body, timeout): a timeout that is not in an options object
        // is the third argument, after the body.
        node.arguments.forEach((argument, index) => {
          const property = getTimeoutProperty(argument)
          if (property !== undefined)
            check(property, name, readNumber(property.initializer, constants))
          const isBody = ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)
          if (
            index === 2 &&
            property === undefined &&
            !isBody &&
            !ts.isObjectLiteralExpression(argument)
          ) {
            check(argument, name, readNumber(argument, constants))
          }
        })
      }
      if (HOOK_CALLS.has(name) && ts.isIdentifier(node.expression)) {
        const [, timeout] = node.arguments
        if (timeout !== undefined) check(timeout, name, readNumber(timeout, constants))
      }
      if (getIsProcessCall(node, processNames, processSpaces)) {
        for (const argument of node.arguments) {
          const property = getTimeoutProperty(argument)
          if (property !== undefined)
            check(property, "a started process", readNumber(property.initializer, constants))
        }
      }
    }
    if (ts.isPropertyAssignment(node) && SET_CONFIG_KEYS.has(node.name.getText())) {
      check(node, node.name.getText(), readNumber(node.initializer, constants))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}

/** The problems in a vitest config: a testTimeout or hookTimeout that is missing or under the floor. */
function findConfigProblems(file: string, root: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
  const constants = readConstants(source)
  const found = new Map<string, ts.PropertyAssignment>()
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && SET_CONFIG_KEYS.has(node.name.getText()))
      found.set(node.name.getText(), node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  const relative = path.relative(root, file).split(path.sep).join("/")
  const problems: string[] = []
  for (const key of CONFIG_KEYS) {
    const property = found.get(key)
    if (property === undefined) {
      problems.push(`${relative} sets no ${key}, so vitest's own default applies`)
      continue
    }
    const value = readNumber(property.initializer, constants)
    if (value >= FLOOR_MS) continue
    const line = source.getLineAndCharacterOfPosition(property.getStart()).line + 1
    const has = Number.isNaN(value) ? "a value this check cannot read" : `${value} ms`
    problems.push(`${relative}:${line} ${key} is ${has}`)
  }
  return problems
}

/** Every problem under `root`: in its default vitest config and in the given test files. */
function findTimeoutProblems(root: string, files: readonly string[]): string[] {
  return [
    ...findConfigProblems(path.join(root, "vitest.config.ts"), root),
    ...files.flatMap((file) => findFileProblems(file, root)),
  ]
}

describe("every test has a timeout with headroom", { timeout: 180_000 }, () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "ipc-slow-timeouts-"))
  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  it("finds each short timeout a config or a test file writes, and passes those with headroom", () => {
    const root = path.join(scratch, "repo")
    mkdirSync(path.join(root, "test"), { recursive: true })
    writeFileSync(
      path.join(root, "vitest.config.ts"),
      'export default { test: { testTimeout: 20_000, include: ["test/**/*.test.ts"] } }\n',
    )
    writeFileSync(
      path.join(root, "test", "planted.test.ts"),
      [
        'import * as childProcess from "node:child_process"',
        'import { spawnSync } from "node:child_process"',
        'import { beforeAll, describe, it, vi } from "vitest"',
        "const SHORT = 30_000",
        "const LONG = 2 * 90_000",
        'describe("short", { timeout: 60_000 }, () => {',
        "  beforeAll(() => {}, 10_000)",
        '  it("a number", () => {}, SHORT)',
        '  it("an object", { timeout: 20_000 }, () => {})',
        '  it.each([1])("each %i", () => {}, 5_000)',
        '  it("a process", () => spawnSync("node", ["-v"], { timeout: 20_000 }))',
        '  it("a spaced process", () => childProcess.execFileSync("node", ["-v"], { timeout: 1_000 }))',
        '  it("unreadable", { timeout: Number("1") }, () => {})',
        "  vi.setConfig({ testTimeout: 5_000 })",
        "})",
        'describe("long", { timeout: LONG }, () => {',
        "  beforeAll(() => {}, 180_000)",
        '  it("a number", () => {}, 120_000)',
        '  it("a process", () => spawnSync("node", ["-v"], { timeout: 180_000 }))',
        '  it("no timeout", () => {})',
        '  it("a timer", () => new Promise((done) => setTimeout(done, 10)))',
        "})",
        "",
      ].join("\n"),
    )
    expect(findTimeoutProblems(root, [path.join(root, "test", "planted.test.ts")])).toEqual([
      "vitest.config.ts:1 testTimeout is 20000 ms",
      "vitest.config.ts sets no hookTimeout, so vitest's own default applies",
      "test/planted.test.ts:6 describe has a timeout of 60000 ms",
      "test/planted.test.ts:7 beforeAll has a timeout of 10000 ms",
      "test/planted.test.ts:8 it has a timeout of 30000 ms",
      "test/planted.test.ts:9 it has a timeout of 20000 ms",
      "test/planted.test.ts:10 it has a timeout of 5000 ms",
      "test/planted.test.ts:11 a started process has a timeout of 20000 ms",
      "test/planted.test.ts:12 a started process has a timeout of 1000 ms",
      "test/planted.test.ts:13 it has a timeout this check cannot read",
      "test/planted.test.ts:14 testTimeout has a timeout of 5000 ms",
    ])
  })

  it("finds no timeout under 120 s in this repository's default config or its test files", () => {
    const files = listFiles(path.join(ROOT, "test"), ".test.ts")
    expect(files.length).toBeGreaterThanOrEqual(MIN_FILES)
    expect(findTimeoutProblems(ROOT, files)).toEqual([])
  })
})
