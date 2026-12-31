// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The platform-skip gate. A test that cannot run on Windows (it proves a POSIX permission bit, a shebang, an
 * executable mode) says so with `it.skipIf(process.platform === "win32")` at a site listed in
 * `test/platform-skips.json`, so a Windows run reports it as skipped. Two ways round that are refused:
 *
 * - a skip at a site the list does not name, found in the source (`listSkipSites`) and in a run's report
 *   (`checkReport`): on Windows every skipped test must sit inside a listed site and every site must skip something;
 *   on any other platform nothing may be skipped;
 * - a test body that returns, continues or asserts only on some platforms (`listPlatformConditionals`): such a test
 *   reports PASSED where it proved nothing, so no skipped-set comparison can see it.
 *
 * It is repository tooling, not shipped: CI runs `node ci/platform-skips.ts <vitest JSON report>` after the suite.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

/** A listed site: where a platform skip is written, and the POSIX behaviour that keeps it off Windows. */
export interface PlatformSkipSite {
  readonly file: string
  readonly line: number
  readonly condition: string
  readonly posix: string
}

/** A site found in the source: the line of its `skipIf`/`runIf`, and the lines of every test it covers. */
export interface FoundSite {
  readonly file: string
  readonly line: number
  readonly condition: string
  readonly ranges: readonly { readonly start: number; readonly end: number }[]
}

/** One place a test body depends on the platform without a skip. */
export interface PlatformConditional {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** The part of a vitest JSON report the gate reads (`includeTaskLocation` gives each test its line). */
export interface VitestReport {
  readonly testResults: readonly {
    readonly name: string
    readonly assertionResults: readonly {
      readonly fullName: string
      readonly status: string
      readonly location?: { readonly line: number; readonly column: number } | null
    }[]
  }[]
}

/**
 * A condition that names the platform: `process.platform`, `os.platform()`, a bare `platform()`, the derived names a
 * test file defines for it, and a root check through `getuid`.
 */
export const PLATFORM_CONDITION =
  /process\.platform|\bos\.platform\(\)|(?<![.\w])platform\(\)|\bisWindows\b|\bIS_WINDOWS\b|\bisPosix\b|\bIS_POSIX\b|\bgetuid\b/u

/**
 * Returns a test for conditions that name the platform in `source`: {@link PLATFORM_CONDITION}, or a name the file
 * derives from it. A name is derived when a declaration gives it a comparison or a logical expression that names the
 * platform (`const onWindows = process.platform === "win32"`, `const posix = !onWindows`); a value chosen by platform
 * (`const NPM = process.platform === "win32" ? "npm.cmd" : "npm"`) is data, not a condition.
 * @param source - the parsed file.
 * @returns whether a condition's text names the platform.
 */
const getPlatformTest = (source: ts.SourceFile): ((condition: string) => boolean) => {
  const names = new Set<string>()
  const declarations: { name: string; text: string }[] = []
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      let value: ts.Expression = node.initializer
      while (ts.isParenthesizedExpression(value)) value = value.expression
      const isCondition =
        (ts.isBinaryExpression(value) &&
          [
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            ts.SyntaxKind.ExclamationEqualsEqualsToken,
            ts.SyntaxKind.EqualsEqualsToken,
            ts.SyntaxKind.ExclamationEqualsToken,
            ts.SyntaxKind.AmpersandAmpersandToken,
            ts.SyntaxKind.BarBarToken,
          ].includes(value.operatorToken.kind)) ||
        (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.ExclamationToken)
      if (isCondition) declarations.push({ name: node.name.text, text: value.getText(source) })
    }
    ts.forEachChild(node, collect)
  }
  collect(source)
  const getNamesDerived = (text: string): boolean =>
    [...names].some((name) =>
      new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`, "u").test(text),
    )
  for (let grew = true; grew;) {
    grew = false
    for (const { name, text } of declarations)
      if (!names.has(name) && (PLATFORM_CONDITION.test(text) || getNamesDerived(text))) {
        names.add(name)
        grew = true
      }
  }
  return (condition) => PLATFORM_CONDITION.test(condition) || getNamesDerived(condition)
}

const TEST_ROOTS = new Set(["it", "test", "describe", "suite"])
const SKIP_NAMES = new Set(["skipIf", "runIf"])
const SKIPPED = new Set(["skipped", "pending", "todo", "disabled"])

const getLine = (source: ts.SourceFile, position: number): number =>
  source.getLineAndCharacterOfPosition(position).line + 1

/** @returns the identifier at the root of a call chain such as `describe.skipIf(c).each(rows)`, if any. */
const getChainRoot = (node: ts.Expression): string | undefined => {
  let current: ts.Expression = node
  for (;;) {
    if (ts.isIdentifier(current)) return current.text
    if (ts.isPropertyAccessExpression(current) || ts.isCallExpression(current))
      current = current.expression
    else return undefined
  }
}

/** @returns the outermost call of the chain a `skipIf(...)` call starts: the call that registers the test. */
const getRegisteringCall = (skip: ts.CallExpression): ts.Node => {
  let node: ts.Node = skip
  while (
    (ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) ||
    (ts.isCallExpression(node.parent) && node.parent.expression === node)
  )
    node = node.parent
  return node
}

/**
 * Finds every `skipIf`/`runIf` on a test or suite whose condition names the platform, with the lines of the tests it
 * covers. A skip held in a constant (`const posixOnly = it.skipIf(...)`) covers every call of that constant.
 * @param file - the file's path, as the list writes it.
 * @param text - its source.
 */
export function listSkipSites(file: string, text: string): FoundSite[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const sites: FoundSite[] = []
  const aliases = new Map<string, { line: number; condition: string }>()
  const getIsPlatform = getPlatformTest(source)
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      SKIP_NAMES.has(node.expression.name.text) &&
      TEST_ROOTS.has(getChainRoot(node.expression.expression) ?? "")
    ) {
      const condition = node.arguments.map((argument) => argument.getText(source)).join(", ")
      if (getIsPlatform(condition)) {
        const line = getLine(source, node.getStart(source))
        const declaration = getRegisteringCall(node).parent
        if (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name))
          aliases.set(declaration.name.text, { line, condition })
        else {
          const registering = getRegisteringCall(node)
          sites.push({
            file,
            line,
            condition,
            ranges: [
              {
                start: getLine(source, registering.getStart(source)),
                end: getLine(source, registering.getEnd()),
              },
            ],
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  for (const [name, { line, condition }] of aliases) {
    const ranges: { start: number; end: number }[] = []
    const collect = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === name
      )
        ranges.push({
          start: getLine(source, node.getStart(source)),
          end: getLine(source, node.getEnd()),
        })
      ts.forEachChild(node, collect)
    }
    collect(source)
    sites.push({ file, line, condition, ranges })
  }
  return sites.sort((a, b) => a.line - b.line)
}

/** @returns whether a node, or anything inside it, returns, continues, breaks or calls `expect`. */
const getHasEffect = (node: ts.Node): boolean => {
  if (ts.isReturnStatement(node) || ts.isContinueStatement(node) || ts.isBreakStatement(node))
    return true
  if (ts.isCallExpression(node) && getChainRoot(node.expression) === "expect") return true
  return ts.forEachChild(node, getHasEffect) === true
}

/**
 * Finds every place a test body returns, continues or asserts only on some platforms: an `if` on the platform whose
 * branches return, continue, break or call `expect`, and `cond && expect(...)` or `cond ? expect(...) : ...`. Platform
 * as data (a file name, a separator, a spawn option, a value a test expects) is not a place.
 * @param file - the file's path.
 * @param text - its source.
 */
export function listPlatformConditionals(file: string, text: string): PlatformConditional[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found: PlatformConditional[] = []
  const getIsPlatform = getPlatformTest(source)
  const add = (node: ts.Node, condition: ts.Node): void => {
    found.push({
      file,
      line: getLine(source, node.getStart(source)),
      text: condition.getText(source),
    })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isIfStatement(node) && getIsPlatform(node.expression.getText(source))) {
      if (
        getHasEffect(node.thenStatement) ||
        (node.elseStatement !== undefined && getHasEffect(node.elseStatement))
      )
        add(node, node.expression)
    } else if (ts.isConditionalExpression(node) && getIsPlatform(node.condition.getText(source))) {
      if (getHasEffect(node.whenTrue) || getHasEffect(node.whenFalse)) add(node, node.condition)
    } else if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      getIsPlatform(node.left.getText(source)) &&
      getHasEffect(node.right)
    )
      add(node, node.left)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/**
 * Compares a run's skipped tests with the listed sites.
 * @param input - the report, the sites found in the source for the listed files, the platform the run was on, and the
 *   folder the report's file names are relative to.
 * @returns one line per problem; empty when the run skipped exactly what the list allows.
 */
export function checkReport(input: {
  readonly report: VitestReport
  readonly sites: readonly FoundSite[]
  readonly platform: string
  readonly root: string
}): string[] {
  const { report, sites, platform, root } = input
  const problems: string[] = []
  const covered = new Map<FoundSite, number>(sites.map((site) => [site, 0]))
  for (const result of report.testResults) {
    const file = path.relative(root, result.name).split(path.sep).join("/")
    for (const test of result.assertionResults) {
      if (!SKIPPED.has(test.status)) continue
      if (platform !== "win32") {
        problems.push(
          `${file}: "${test.fullName}" was skipped on ${platform}; only a Windows run may skip a test.`,
        )
        continue
      }
      const line = test.location?.line
      if (line === undefined) {
        problems.push(
          `${file}: "${test.fullName}" was skipped and the report gives no line; set test.includeTaskLocation in vitest.config.ts.`,
        )
        continue
      }
      const site = sites.find(
        (candidate) =>
          candidate.file === file &&
          candidate.ranges.some((range) => line >= range.start && line <= range.end),
      )
      if (site === undefined)
        problems.push(
          `${file}:${String(line)}: "${test.fullName}" was skipped, but no site in test/platform-skips.json covers it. List the site with the POSIX behaviour it needs, or let the test run.`,
        )
      else covered.set(site, (covered.get(site) ?? 0) + 1)
    }
  }
  if (platform === "win32")
    for (const [site, count] of covered)
      if (count === 0)
        problems.push(
          `${site.file}:${String(site.line)}: the listed site skipped no test on Windows; remove it from test/platform-skips.json, or find why it ran.`,
        )
  return problems
}

/**
 * Reads the listed sites and finds each in its file.
 * @param root - the repository.
 * @param listFile - the list's path inside it.
 * @returns the sites found, and a problem for each listed site the source no longer has.
 */
export function readSites(
  root: string,
  listFile = "test/platform-skips.json",
): { sites: FoundSite[]; problems: string[] } {
  const list = JSON.parse(readFileSync(path.join(root, listFile), "utf8")) as {
    sites: PlatformSkipSite[]
  }
  const sites: FoundSite[] = []
  const problems: string[] = []
  for (const listed of list.sites) {
    const found = listSkipSites(
      listed.file,
      readFileSync(path.join(root, listed.file), "utf8"),
    ).find((site) => site.line === listed.line)
    if (found === undefined)
      problems.push(
        `${listed.file}:${String(listed.line)}: listed in ${listFile}, but no platform skip is there.`,
      )
    else sites.push(found)
  }
  return { sites, problems }
}

const entry = process.argv[1]
if (entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url)) {
  const reportFile = process.argv[2]
  if (reportFile === undefined) {
    console.error("usage: node ci/platform-skips.ts <vitest JSON report>")
    process.exit(2)
  }
  const root = process.cwd()
  const { sites, problems } = readSites(root)
  const report = JSON.parse(readFileSync(reportFile, "utf8")) as VitestReport
  problems.push(...checkReport({ report, sites, platform: process.platform, root }))
  for (const problem of problems) console.error(problem)
  console.log(
    problems.length === 0
      ? `platform skips: ${String(sites.length)} listed sites, the run skipped only what they allow on ${process.platform}.`
      : `platform skips: ${String(problems.length)} problem(s).`,
  )
  process.exit(problems.length === 0 ? 0 : 1)
}
