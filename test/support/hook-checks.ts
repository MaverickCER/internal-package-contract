/**
 * Where a test file checks its setup. vitest reports the tests of a suite whose `beforeAll` throws or fails an
 * assertion as skipped, not failed, so a missing build, install, service or command checked there passes per test in
 * silence. These readers find such checks for hook-checks.test.ts. Shared, byte for byte, by every package that adopts
 * it; a package's own helper names and allowed sites live in hook-checks.allow.json beside the test.
 */
import { readdirSync } from "node:fs"
import path from "node:path"

import ts from "typescript"

/** The require helpers a package has when its allow list names none: they fail loudly when a build or install is missing. */
export const DEFAULT_REQUIRE_CALLS: readonly string[] = ["requireBuilt", "requireInstalled"]

/** The calls that assert: `expect(...)`, `expect.soft(...)`, `assert(...)` and `assert.ok(...)` all start with one. */
const ASSERTIONS = new Set(["expect", "assert"])

/** The test functions; a call through one of them, such as `it.each(rows)(...)`, takes the root name. */
const TEST_FUNCTIONS = new Set(["describe", "it", "test", "bench", "suite"])

/** The hooks, called bare (`beforeAll(...)`) or through a test function (Playwright's `test.beforeAll(...)`). */
const HOOKS = new Set(["beforeAll", "beforeEach", "afterAll", "afterEach"])

/** Folders never read: sample sources, and installed packages. */
const NOT_READ = new Set(["fixtures", "node_modules"])

/** One call chain or `throw`: the name the callee starts with, or "throw"; the test function or hook it runs in; its line. */
interface Site {
  readonly name: string
  readonly scope: string
  readonly line: number
}

/** The name a callee such as `it.concurrent.each` starts with. */
function readRootName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) {
    return readRootName(node.expression)
  }
  return undefined
}

/** The test function or hook a call is made through: `beforeAll` for `test.beforeAll(...)`, `it` for `it.each(...)(...)`. */
function readScopeName(callee: ts.Expression): string | undefined {
  if (
    ts.isPropertyAccessExpression(callee) &&
    HOOKS.has(callee.name.text) &&
    TEST_FUNCTIONS.has(readRootName(callee.expression) ?? "")
  ) {
    return callee.name.text
  }
  const root = readRootName(callee)
  return root !== undefined && (TEST_FUNCTIONS.has(root) || HOOKS.has(root)) ? root : undefined
}

/** True when `call` is the last link of its chain: `expect(x).toBe(y)` is one assertion, not two. */
function getIsOutermost(call: ts.CallExpression): boolean {
  const parent = call.parent
  return !(
    (ts.isCallExpression(parent) || ts.isPropertyAccessExpression(parent)) &&
    parent.expression === call
  )
}

/**
 * Every call chain and every `throw` in a file, with the test function or hook it runs in: the nearest enclosing
 * `describe`, `it`, `test`, `bench`, `suite` or hook call, or "top level". A callback written inline in a hook, such as
 * `beforeAll(() => list.forEach(() => expect(...)))`, runs in that hook. A function declared elsewhere is read where it
 * is declared. A `.tsx` file is parsed as TSX, any other as TypeScript, where `<T>value` is a type assertion.
 */
function listSites(file: string, source: string): Site[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const found: Site[] = []
  const getLineOf = (node: ts.Node): number =>
    parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1
  const visit = (node: ts.Node, scope: string): void => {
    let inside = scope
    if (ts.isThrowStatement(node)) found.push({ name: "throw", scope, line: getLineOf(node) })
    if (ts.isCallExpression(node)) {
      const name = readRootName(node.expression)
      if (name !== undefined && getIsOutermost(node))
        found.push({ name, scope, line: getLineOf(node) })
      inside = readScopeName(node.expression) ?? scope
    }
    ts.forEachChild(node, (child) => {
      visit(child, inside)
    })
  }
  visit(parsed, "top level")
  return found
}

/**
 * Each call of a require helper in a file, with the test function or hook it runs in. The call belongs in the describe
 * body, where the file then fails at collection, or in `beforeEach` or the test; never in `beforeAll`. A call matches
 * by name, so a local function with a helper's name counts as that helper.
 * @param file - The path to report.
 * @param source - The file's text.
 * @param requireCalls - The package's require helpers, such as {@link DEFAULT_REQUIRE_CALLS}.
 * @returns One `file:line: helper in scope` line per call; the scope is "top level" outside every test function and
 * hook.
 */
export function listRequirePlacements(
  file: string,
  source: string,
  requireCalls: readonly string[],
): string[] {
  return listSites(file, source)
    .filter((site) => requireCalls.includes(site.name))
    .map((site) => `${file}:${String(site.line)}: ${site.name} in ${site.scope}`)
}

/**
 * Each assertion and each `throw` in a `beforeAll`, directly or in a callback written inline there, such as a check that
 * the build exists. A check belongs in the describe body, as a require helper, or in a test; a setup step that must
 * throw when it fails is listed in the package's allow list.
 * @param file - The path to report.
 * @param source - The file's text.
 * @returns One `file:line: expect in beforeAll` (or `assert`, or `throw`) line per site.
 */
export function listBeforeAllChecks(file: string, source: string): string[] {
  return listSites(file, source)
    .filter(
      (site) => (ASSERTIONS.has(site.name) || site.name === "throw") && site.scope === "beforeAll",
    )
    .map((site) => `${file}:${String(site.line)}: ${site.name} in beforeAll`)
}

/**
 * Every TypeScript source under `test/` in `root`, as a path from `root` with `/` separators, sorted. Folders named
 * fixtures or node_modules are left out, and a symbolic link is never followed, so a link back up the tree cannot loop.
 * @param root - The repository root.
 * @returns The paths.
 */
export function listSources(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`
      if (entry.isDirectory() && !NOT_READ.has(entry.name)) walk(file)
      else if (entry.isFile() && /\.tsx?$/.test(entry.name)) found.push(file)
    }
  }
  walk("test")
  return found.sort()
}
