// Every conditional skip in the tests is listed in skip-list.json, keyed by file, title and condition, and the list is
// exact: a new skip, a removed one or an edited condition fails here. A skip is only for a platform: an operating
// system, the user the tests run as, or a browser engine. A test that needs an outside service or tool runs in its own
// config that CI runs, and fails with a named error when the service is missing. A missing build output or installed
// example never skips either: the test fails instead, naming the step to run.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "../..")

/**
 * What this repository holds: the only lines a package that adopts this file changes. `helper` is a file under test/
 * that is not a test, which the finder must read because a skip condition may live in a helper. `minFiles` is a floor
 * on the files it finds: set it from the repository's real count of test files less a small margin, and never to 0, so a
 * broken walk still fails. `hasSpecs` says whether any `.spec.ts` file exists, such as a Playwright spec.
 */
const REPO = {
  helper: "test/support.ts",
  minFiles: 380,
  hasSpecs: false,
} as const

/** One skip: the file, the title of the suite or test it skips, and the condition as written. */
interface Skip {
  readonly file: string
  readonly title: string
  readonly condition: string
}

const TEST_FUNCTIONS = new Set(["describe", "it", "test", "bench", "suite"])

/** The text of a title argument: a string, or a template as written. */
function getTitleText(node: ts.Expression | undefined, source: ts.SourceFile): string {
  if (node === undefined) return ""
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return node.getText(source)
}

/** The name a call is made through: `describe` for `describe.skipIf(...)`, `context` for `context.skip()`. */
function getRootName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) {
    return getRootName(node.expression)
  }
  return undefined
}

/** The title of the nearest `it(...)`, `test(...)` or `describe(...)` call around `node`. */
function findEnclosingTitle(node: ts.Node, source: ts.SourceFile): string {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (ts.isCallExpression(n) && TEST_FUNCTIONS.has(getRootName(n.expression) ?? "")) {
      return getTitleText(n.arguments[0], source)
    }
  }
  return ""
}

/** The condition of the nearest `if` whose then-branch holds `node`, as written. */
function findEnclosingIf(node: ts.Node, source: ts.SourceFile): string {
  for (let n: ts.Node = node; n.parent !== undefined; n = n.parent) {
    if (ts.isIfStatement(n.parent) && n.parent.thenStatement === n) {
      return n.parent.expression.getText(source)
    }
    if (ts.isFunctionLike(n.parent)) return ""
  }
  return ""
}

/** True for `x.skipIf(c)` and `x.runIf(c)`. */
function getIsGate(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ["skipIf", "runIf"].includes(node.expression.name.text)
  )
}

/** The first `skipIf` or `runIf` call down a chain such as `it.skipIf(c).each(rows)`. */
function findGate(node: ts.Expression): ts.CallExpression | undefined {
  for (let n: ts.Expression = node; ;) {
    if (getIsGate(n)) return n
    if (ts.isCallExpression(n) || ts.isPropertyAccessExpression(n)) n = n.expression
    else return undefined
  }
}

/** True when `call` is the last link of its chain: no call or member access continues it. */
function getIsOutermost(call: ts.CallExpression): boolean {
  const parent = call.parent
  return !(
    (ts.isCallExpression(parent) && parent.expression === call) ||
    (ts.isPropertyAccessExpression(parent) && parent.expression === call)
  )
}

/** "alias <name>" for `test.skip` used as a value bound to a variable, else "alias". */
function getAliasTitle(node: ts.Node, source: ts.SourceFile): string {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (ts.isVariableDeclaration(n)) return `alias ${n.name.getText(source)}`
    if (ts.isFunctionLike(n) || ts.isSourceFile(n)) break
  }
  return "alias"
}

/** The condition under which a `test.skip` value is chosen: `c` in `c ? test.skip : test`, `!(c)` in the other arm. */
function getAliasCondition(node: ts.Node, source: ts.SourceFile): string {
  let n: ts.Node = node
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent
  const choice = n.parent
  if (ts.isConditionalExpression(choice)) {
    const condition = choice.condition.getText(source)
    if (choice.whenTrue === n) return condition
    if (choice.whenFalse === n) return `!(${condition})`
  }
  return ""
}

/**
 * The skips in `text`: `x.skipIf(c)("title")` and `x.runIf(c)("title")`, also with more chain before the title, such as
 * `it.skipIf(c).each(rows)("title")`, and a gate bound to a variable (`const t = it.skipIf(c)`, "alias t");
 * `test.skip(c, reason)` inside a test, with that test's title; `x.skip("title")` with no condition; `context.skip()`
 * inside a test, with its own condition argument or else the condition of the `if` around it; and `test.skip` used as a
 * value, such as `const t = live ? test : test.skip`, titled "alias t" with the condition under which the alias skips.
 * A todo (`it.todo("title")`, also on describe, test, bench and suite and through a chain) runs nothing, so it is
 * listed like a skip with no condition; `todo` on anything but a test function is an app's own method and is not read.
 */
function findSkips(file: string, text: string): Skip[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: Skip[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const gate = getIsOutermost(node) ? (getIsGate(node) ? node : findGate(callee)) : undefined
      if (gate !== undefined) {
        const condition = gate.arguments[0]?.getText(source) ?? ""
        const runIf =
          ts.isPropertyAccessExpression(gate.expression) && gate.expression.name.text === "runIf"
        const title =
          gate === node ? getAliasTitle(node, source) : getTitleText(node.arguments[0], source)
        found.push({ file, title, condition: runIf ? `!(${condition})` : condition })
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "todo" &&
        TEST_FUNCTIONS.has(getRootName(callee.expression) ?? "")
      ) {
        found.push({ file, title: getTitleText(node.arguments[0], source), condition: "" })
      } else if (ts.isPropertyAccessExpression(callee) && callee.name.text === "skip") {
        const through = getRootName(callee.expression) ?? ""
        const first = node.arguments[0]
        if (
          TEST_FUNCTIONS.has(through) &&
          first !== undefined &&
          (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))
        ) {
          found.push({ file, title: getTitleText(first, source), condition: "" })
        } else if (TEST_FUNCTIONS.has(through)) {
          found.push({
            file,
            title: findEnclosingTitle(node, source),
            condition: first?.getText(source) ?? "",
          })
        } else {
          const own =
            first !== undefined && !ts.isStringLiteralLike(first)
              ? first.getText(source)
              : undefined
          found.push({
            file,
            title: findEnclosingTitle(node, source),
            condition: own ?? findEnclosingIf(node, source),
          })
        }
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "skip" &&
      TEST_FUNCTIONS.has(getRootName(node.expression) ?? "") &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node)
    ) {
      found.push({
        file,
        title: getAliasTitle(node, source),
        condition: getAliasCondition(node, source),
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const HOOKS = new Set(["beforeAll", "beforeEach", "afterAll", "afterEach"])

/** True when `text` reads the platform: `process.platform`, `os.platform()`, a uid check or an isWindows-style name. */
function getReadsPlatform(text: string): boolean {
  const withoutPathMath = text.replace(/\bpath\.(posix|win32)\b/g, "")
  return /\bprocess\.platform\b|\bplatform\(\)|\bgetuid\b|\b(is_?|IS_)?(windows|win32|posix|darwin|macos|linux)\b/i.test(
    withoutPathMath,
  )
}

/** True when `node` holds a call to `expect`, written as `expect(...)` or `expect.soft(...)`. */
function getHoldsExpect(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && getRootName(node.expression) === "expect") return true
  return ts.forEachChild(node, getHoldsExpect) === true
}

/** True when `node` sits inside the function a test or hook call runs. */
function getIsInTestBody(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (
      ts.isFunctionLike(n) &&
      ts.isCallExpression(n.parent) &&
      n.parent.arguments.includes(n as ts.Expression) &&
      (TEST_FUNCTIONS.has(getRootName(n.parent.expression) ?? "") ||
        HOOKS.has(getRootName(n.parent.expression) ?? ""))
    ) {
      return true
    }
  }
  return false
}

/**
 * Silent skips in `text` (fleet class R): inside a test or hook body, an `if` on the platform, or a ternary or
 * `&&`/`||` on the platform whose branch holds an `expect`; and a table row spread in on any condition
 * ({@link findVanishingRow}). On that platform the test shows passed, not skipped,
 * so a skipped-set gate cannot see the missing check. Not read: a `shell:` option, a `skipIf`/`runIf` condition
 * (outside the body), `path.posix` or `path.win32` math, and a ternary that only picks a value.
 */
function findSilentPlatformSkips(file: string, text: string): Skip[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: Skip[] = []
  const visit = (node: ts.Node): void => {
    let condition: ts.Expression | undefined
    if (ts.isIfStatement(node)) condition = node.expression
    else if (
      ts.isConditionalExpression(node) &&
      (getHoldsExpect(node.whenTrue) || getHoldsExpect(node.whenFalse))
    ) {
      condition = node.condition
    } else if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      getHoldsExpect(node.right)
    ) {
      condition = node.left
    }
    if (
      condition !== undefined &&
      getReadsPlatform(condition.getText(source)) &&
      getIsInTestBody(node)
    ) {
      found.push({
        file,
        title: findEnclosingTitle(node, source),
        condition: condition.getText(source),
      })
    }
    const vanish = findVanishingRow(node, source)
    if (vanish !== undefined) found.push({ file, ...vanish })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** `x` without the parentheses around it. */
function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node
}

/** The title of a table test: `it.each(rows)("title", fn)` around the `.each(rows)` call. */
function getTableTitle(each: ts.CallExpression, source: ts.SourceFile): string | undefined {
  const callee = each.expression
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "each") return undefined
  if (!TEST_FUNCTIONS.has(getRootName(callee.expression) ?? "")) return undefined
  const outer = each.parent
  return ts.isCallExpression(outer) && outer.expression === each
    ? getTitleText(outer.arguments[0], source)
    : ""
}

/**
 * A table row spread in on a condition, `...(win32 ? [] : [row])`, in an array that `it.each` or `test.each` reads
 * directly or through a variable of the same file. Where the condition says so, the row is gone, not skipped. The
 * condition recorded is the one under which the row vanishes.
 */
function findVanishingRow(
  node: ts.Node,
  source: ts.SourceFile,
): { title: string; condition: string } | undefined {
  if (!ts.isSpreadElement(node) || !ts.isArrayLiteralExpression(node.parent)) return undefined
  const choice = unwrap(node.expression)
  if (!ts.isConditionalExpression(choice)) return undefined
  const getIsEmpty = (arm: ts.Expression): boolean => {
    const value = unwrap(arm)
    return ts.isArrayLiteralExpression(value) && value.elements.length === 0
  }
  if (getIsEmpty(choice.whenTrue) === getIsEmpty(choice.whenFalse)) return undefined
  const text = choice.condition.getText(source)
  const condition = getIsEmpty(choice.whenTrue) ? text : `!(${text})`
  const table = node.parent
  if (ts.isCallExpression(table.parent) && table.parent.arguments.includes(table)) {
    const title = getTableTitle(table.parent, source)
    return title === undefined ? undefined : { title, condition }
  }
  if (ts.isVariableDeclaration(table.parent) && ts.isIdentifier(table.parent.name)) {
    const name = table.parent.name.text
    let title: string | undefined
    const findTableCall = (n: ts.Node): void => {
      if (
        title === undefined &&
        ts.isCallExpression(n) &&
        n.arguments.some((arg) => ts.isIdentifier(arg) && arg.text === name)
      ) {
        title = getTableTitle(n, source)
      }
      ts.forEachChild(n, findTableCall)
    }
    findTableCall(source)
    return title === undefined ? undefined : { title, condition }
  }
  return undefined
}

/**
 * Every source file under test/, as a path from the repository root: test files and the helpers they import, so a
 * skip alias written in a helper is read too; and every `*.test.*` or `*.spec.*` file elsewhere, such as an example's
 * end-to-end specs. Folders named fixtures hold sample source, not tests, and are left out, as are installed and
 * generated folders. `from` is the repository root; a test passes a scratch tree.
 */
const NOT_READ = new Set([
  "fixtures",
  "node_modules",
  "dist",
  "coverage",
  ".stryker-tmp",
  "reports",
  "test-results",
  ".git",
])

function testFiles(from: string = ROOT): string[] {
  const found: string[] = []
  const walk = (dir: string, underTest: boolean): void => {
    for (const entry of readdirSync(path.join(from, dir))) {
      const file = path.join(dir, entry)
      if (statSync(path.join(from, file)).isDirectory()) {
        if (!NOT_READ.has(entry)) walk(file, underTest || (dir === "." && entry === "test"))
      } else if (
        underTest ? /\.[cm]?[tj]sx?$/.test(entry) : /\.(test|spec)\.[cm]?[tj]sx?$/.test(entry)
      ) {
        found.push(file.split(path.sep).join("/"))
      }
    }
  }
  walk(".", false)
  return found.sort()
}

const LISTED = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "skip-list.json"), "utf8"),
) as Skip[]

describe("the skip list", () => {
  it("finds a skipIf with its title and condition, and a runIf as the negated condition", () => {
    expect(
      findSkips("a.test.ts", 'describe.skipIf(url === undefined)("on a server", () => {})'),
    ).toEqual([{ file: "a.test.ts", title: "on a server", condition: "url === undefined" }])
    // Read as TSX, the type parameter would open a tag that swallows the rest of the file.
    const generic = 'const wait = <T>(call: T) => call\nit.skipIf(isOld)("new", () => {})'
    expect(findSkips("a.test.ts", generic)).toEqual([
      { file: "a.test.ts", title: "new", condition: "isOld" },
    ])
    expect(findSkips("a.test.ts", 'it.runIf(IN_CI)("in CI", () => {})')).toEqual([
      { file: "a.test.ts", title: "in CI", condition: "!(IN_CI)" },
    ])
  })

  it("finds context.skip() returned inside an if, with the if's condition and the test's title", () => {
    const text =
      'it("stores", async (context) => {\n  if (factory === undefined) return context.skip()\n})'
    expect(findSkips("a.test.ts", text)).toEqual([
      { file: "a.test.ts", title: "stores", condition: "factory === undefined" },
    ])
  })

  it("finds a Playwright test.skip with the enclosing test's title, and a plain skip with its own", () => {
    const text =
      'test("signs in", async ({ browserName }) => {\n  test.skip(browserName !== "chromium", "one")\n})\nit.skip("later", () => {})'
    expect(findSkips("a.spec.ts", text)).toEqual([
      { file: "a.spec.ts", title: "signs in", condition: 'browserName !== "chromium"' },
      { file: "a.spec.ts", title: "later", condition: "" },
    ])
  })

  it("finds test.skip used as a value, and context.skip() with its own condition", () => {
    const alias =
      'const live = process.env.KEY !== undefined\nconst t = live ? test : test.skip\nt("calls", () => {})'
    expect(findSkips("a.test.ts", alias)).toEqual([
      { file: "a.test.ts", title: "alias t", condition: "!(live)" },
    ])
    const runtime =
      'it("reads", (context) => {\n  context.skip(server === undefined, "no server")\n})'
    expect(findSkips("a.test.ts", runtime)).toEqual([
      { file: "a.test.ts", title: "reads", condition: "server === undefined" },
    ])
  })

  it("finds a gate followed by more chain, and a gate bound to a variable", () => {
    const chained =
      'it.skipIf(!built)\n  .each(rows)("%s loads", (row) => {})\ndescribe.skipIf(a).only("b", () => {})'
    expect(findSkips("a.test.ts", chained)).toEqual([
      { file: "a.test.ts", title: "%s loads", condition: "!built" },
      { file: "a.test.ts", title: "b", condition: "a" },
    ])
    expect(findSkips("a.ts", "export const pgTest = test.runIf(live)")).toEqual([
      { file: "a.ts", title: "alias pgTest", condition: "!(live)" },
    ])
  })

  it("finds a todo on describe, it and test, and through a chain, but not an app's own todo method", () => {
    const text =
      'describe.todo("a")\nit.todo("b")\ntest.todo("c")\nit.concurrent.todo("d")\nit.todo(NAME)\nlist.todo("buy milk")'
    expect(findSkips("a.test.ts", text)).toEqual([
      { file: "a.test.ts", title: "a", condition: "" },
      { file: "a.test.ts", title: "b", condition: "" },
      { file: "a.test.ts", title: "c", condition: "" },
      { file: "a.test.ts", title: "d", condition: "" },
      { file: "a.test.ts", title: "NAME", condition: "" },
    ])
  })

  it("finds bench.skip and suite.skip with their own titles", () => {
    const text =
      'describe("outer", () => {\n  bench.skip("t", () => {})\n  suite.skip("s", () => {})\n})'
    expect(findSkips("a.bench.ts", text)).toEqual([
      { file: "a.bench.ts", title: "t", condition: "" },
      { file: "a.bench.ts", title: "s", condition: "" },
    ])
  })

  it("finds a silent platform skip in a test or hook body, as an if, a short circuit or a ternary with an expect", () => {
    const text = [
      'it("reads", () => {\n  if (process.platform === "win32") return\n  expect(1).toBe(1)\n})',
      'it("x", () => {\n  for (const f of files) {\n    if (isWindows) continue\n    expect(f).toBe(1)\n  }\n})',
      'test("y", () => {\n  process.getuid?.() === 0 || expect(a).toBe(1)\n})',
      'it("z", () => {\n  os.platform() !== "win32" ? expect(a).toBe(1) : undefined\n})',
      'describe("d", () => {\n  beforeAll(() => {\n    if (IS_WINDOWS) return\n  })\n})',
    ].join("\n")
    expect(findSilentPlatformSkips("a.test.ts", text)).toEqual([
      { file: "a.test.ts", title: "reads", condition: 'process.platform === "win32"' },
      { file: "a.test.ts", title: "x", condition: "isWindows" },
      { file: "a.test.ts", title: "y", condition: "process.getuid?.() === 0" },
      { file: "a.test.ts", title: "z", condition: 'os.platform() !== "win32"' },
      { file: "a.test.ts", title: "d", condition: "IS_WINDOWS" },
    ])
  })

  it("finds a table row spread in on a condition, directly or through a variable", () => {
    const text = [
      'it.each([row1, ...(win32 ? [] : [row2])])("loads %s", (r) => {})',
      "const rows = [a, ...(modeEnforced ? [b] : [])]",
      'test.each(rows)("enforces %s", (r) => {})',
    ].join("\n")
    expect(findSilentPlatformSkips("a.test.ts", text)).toEqual([
      { file: "a.test.ts", title: "loads %s", condition: "win32" },
      { file: "a.test.ts", title: "enforces %s", condition: "!(modeEnforced)" },
    ])
  })

  it("reads no shell option, skipIf condition, path math, value ternary or spread outside a table", () => {
    const text = [
      'it("runs", () => {\n  spawnSync("npm", ["pack"], { shell: process.platform === "win32" })\n})',
      'it.skipIf(process.platform === "win32")("t", () => {\n  expect(1).toBe(1)\n})',
      'it("joins", () => {\n  if (path.posix.isAbsolute(p)) {\n    expect(p).toBe("/")\n  }\n})',
      'it("sep", () => {\n  const sep = isWindows ? "\\\\" : "/"\n  expect(sep.length).toBe(1)\n})',
      'it("args", () => {\n  const args = ["pack", ...(dry ? ["--dry-run"] : [])]\n  expect(args.length).toBe(1)\n})',
    ].join("\n")
    expect(findSilentPlatformSkips("a.test.ts", text)).toEqual([])
  })

  it("reads test sources under test/ and test or spec files elsewhere, never installed or fixture folders", () => {
    const tree = mkdtempSync(path.join(tmpdir(), "skip-list-"))
    try {
      for (const file of [
        "test/a.test.ts",
        "test/support/helper.ts",
        "test/helpers/require-built.ts",
        "test/fixtures/sample.test.ts",
        "examples/app/e2e/a.spec.ts",
        "examples/app/src/page.ts",
        "examples/app/node_modules/x/b.test.ts",
      ]) {
        mkdirSync(path.join(tree, path.dirname(file)), { recursive: true })
        writeFileSync(path.join(tree, file), "")
      }
      expect(testFiles(tree)).toEqual([
        "examples/app/e2e/a.spec.ts",
        "test/a.test.ts",
        "test/helpers/require-built.ts",
        "test/support/helper.ts",
      ])
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  it("reads every test file", () => {
    const files = testFiles()
    expect(files.length).toBeGreaterThan(REPO.minFiles)
    expect(files).toContain("test/meta/skip-list.test.ts")
    expect(
      existsSync(path.join(ROOT, REPO.helper)),
      `REPO.helper names ${REPO.helper}, which does not exist`,
    ).toBe(true)
    expect(files).toContain(REPO.helper)
    expect(files.some((file) => file.split("/").includes("fixtures"))).toBe(false)
    expect(files.some((file) => file.endsWith(".spec.ts"))).toBe(REPO.hasSpecs)
    expect(files.some((file) => file.split("/").includes("node_modules"))).toBe(false)
  })

  it("lists every skip in the tests exactly", () => {
    const found = testFiles().flatMap((file) =>
      findSkips(file, readFileSync(path.join(ROOT, file), "utf8")),
    )
    // The message names each changed row: vitest's report cuts a long array to "[ …(n) ]".
    const getKey = (skip: Skip): string => JSON.stringify([skip.file, skip.title, skip.condition])
    const listedKeys = new Set(LISTED.map(getKey))
    const foundKeys = new Set(found.map(getKey))
    const added = found.filter((skip) => !listedKeys.has(getKey(skip))).map(getKey)
    const removed = LISTED.filter((skip) => !foundKeys.has(getKey(skip))).map(getKey)
    expect(
      found,
      `not listed:\n${added.join("\n")}\nlisted, not found:\n${removed.join("\n")}`,
    ).toEqual(LISTED)
  })

  it("has no silent platform skip and no table row spread in on a condition", () => {
    const found = testFiles().flatMap((file) =>
      findSilentPlatformSkips(file, readFileSync(path.join(ROOT, file), "utf8")),
    )
    expect(found, found.map((skip) => JSON.stringify(skip)).join("\n")).toEqual([])
  })
})
