// No check, script or managed copy cuts a list of findings short. A check that prints "...and 12 more" hides the
// findings a reader needs to act on, and a reader who fixes the ones shown meets the rest one run at a time. The
// audit reads the source with the TypeScript compiler API, for two shapes:
//
// - a string or template literal that holds a truncation marker: "and ${n} more", "and ${n} others", "+${n} more",
//   "…(${n})", "... and 3 more", or a literal that is only an ellipsis (`" …"`), which a cut list ends with;
// - `.slice(0, N)`, N a number or a name, whose result is listed: mapped, joined or spread into a list.
//
// A slice that is not a list of findings (a package's scope and name, a search box's top matches) and a cut a bounded
// output needs are named in EXCEPTIONS with why. A cut also names the text it prints instead, which says how much was
// cut and where the whole of it is. An exception the source no longer matches fails, so none goes stale.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const DIRECTORIES = ["checks", "scripts", "runtime", "bin"]

/** One finding: where, which rule, and the source text. */
interface Cut {
  readonly file: string
  readonly line: number
  readonly rule: "marker" | "slice"
  readonly text: string
}

/**
 * A slice that lists no findings, or a cut a bounded output needs, and the reason. A cut also gives the text it prints
 * to say where the rest is (`notice`), and the test that asserts that text in the rendered output (`shownIn`).
 */
interface Exception {
  readonly file: string
  readonly text: string
  readonly reason: string
  readonly notice?: string
  readonly shownIn?: { readonly test: string; readonly text: string }
}

const EXCEPTIONS: readonly Exception[] = [
  {
    file: "scripts/report/render.mjs",
    text: "all.slice(0, SECTION_LINES)",
    reason:
      "The change report is pasted into a pull request, so each check's words under its heading are bounded; the report says the rest is in report.json.",
    notice: '"The rest is in reports/contract/report.json."',
    shownIn: {
      test: "test/change-report-sections.test.ts",
      text: 'expect(text).toContain("The rest is in reports/contract/report.json.")',
    },
  },
  {
    file: "scripts/report/render.mjs",
    text: "moved\n          .slice(0, MOVES_SHOWN)",
    reason:
      "The change report's benchmark table shows the largest moves, so a pull request stays readable; it says how many there are and that each suite's results.json holds them all.",
    notice:
      "largest moves of ${String(moved.length)}; each suite's benchmarks/<suite>/results.json holds them all.",
    shownIn: {
      test: "test/change-report-render-exact.test.ts",
      text: "\"The 20 largest moves of 21; each suite's benchmarks/<suite>/results.json holds them all.",
    },
  },
  {
    file: "scripts/contract-help.mjs",
    text: ".slice(0, count)",
    reason: 'getRankedNames returns the few nearest names for a "Did you mean" hint, not findings.',
  },
  {
    file: "scripts/site/assets/script.js",
    text: "matches.slice(0, 20)",
    reason:
      "The generated site's search box shows the top matches as the reader types; it lists no findings.",
  },
  {
    file: "scripts/packed-consumer/plan.mjs",
    text: "parts.slice(0, 2)",
    reason:
      "The scope and name of a scoped package (`@scope/name/sub` to `@scope/name`), not a list.",
  },
  {
    file: "scripts/benchmark/kit/define.mjs",
    text: ".slice(0, 8)",
    reason:
      "The message quotes the first words of a sentence that is too long, so the reader finds it; it lists no findings.",
  },
]

const MARKER =
  /\band \$\{[^}]*\} (?:more|others)\b|\+\$\{[^}]*\} more\b|…\(\$\{|\.\.\. ?and \d+ (?:more|others)\b|^\s*(?:…|\.\.\.)\s*$/u

/** @returns every .ts, .mts, .js and .mjs file under the folder, declarations left out. */
function getSourceFiles(directory: string): string[] {
  const absolute = path.join(ROOT, directory)
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:m?ts|m?js)$/u.test(entry.name))
    .filter((entry) => !/\.d\.m?ts$/u.test(entry.name))
    .map((entry) =>
      path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"),
    )
}

/** @returns a literal's text with each substitution written as `${...}`, the way the marker pattern reads it. */
function getLiteralText(node: ts.Node, source: ts.SourceFile): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.map(
        (span) => `\${${span.expression.getText(source)}}${span.literal.text}`,
      ),
    ].join("")
  }
  return undefined
}

/** @returns whether a `.slice(0, N)` call's result is listed: mapped, joined, or spread into a list. */
function getIsListed(call: ts.CallExpression): boolean {
  const parent = call.parent
  if (ts.isSpreadElement(parent)) return true
  return (
    ts.isPropertyAccessExpression(parent) &&
    parent.expression === call &&
    ["map", "join", "flatMap", "forEach"].includes(parent.name.text)
  )
}

/** @returns whether a call is `<x>.slice(0, N)`, N a number or a name: a fixed count, not an end worked out. */
function getIsSliceFromStart(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false
  const [start, end] = node.arguments
  return (
    node.expression.name.text === "slice" &&
    node.arguments.length === 2 &&
    start !== undefined &&
    ts.isNumericLiteral(start) &&
    start.text === "0" &&
    end !== undefined &&
    (ts.isNumericLiteral(end) || ts.isIdentifier(end))
  )
}

/** @returns each cut in one file's source. */
function getCutsIn(file: string, text: string): Cut[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const cuts: Cut[] = []
  const add = (node: ts.Node, rule: Cut["rule"]) => {
    cuts.push({
      file,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      rule,
      text: node.getText(source),
    })
  }
  const visit = (node: ts.Node): void => {
    const literal = getLiteralText(node, source)
    if (literal !== undefined && MARKER.test(literal)) add(node, "marker")
    if (getIsSliceFromStart(node) && getIsListed(node)) add(node, "slice")
    ts.forEachChild(node, visit)
  }
  visit(source)
  return cuts
}

const FILES = DIRECTORIES.flatMap(getSourceFiles)
const CUTS = FILES.flatMap((file) => getCutsIn(file, readFileSync(path.join(ROOT, file), "utf8")))

describe("getCutsIn", () => {
  it("finds a counted remainder in a template, however it is worded", () => {
    for (const line of [
      "`...and ${String(n)} more.`",
      "`, +${String(n)} more file(s)`",
      "`and ${n} others`",
      "`…(${n})`",
      '"... and 3 more"',
      '" …"',
    ]) {
      expect(getCutsIn("a.ts", `const x = ${line}`), line).toMatchObject([
        { rule: "marker", line: 1 },
      ])
    }
  })

  it("finds a list cut by a slice from its start, mapped, joined or spread", () => {
    for (const line of [
      "items.slice(0, MAX).map(f)",
      "items.slice(0, 10).join(', ')",
      "[...items.slice(0, LIMIT), 'x']",
    ]) {
      expect(getCutsIn("a.ts", `const x = ${line}`), line).toMatchObject([{ rule: "slice" }])
    }
  })

  it("leaves a date, a hash prefix, a cut string, an end worked out and prose that says more", () => {
    const text = [
      "const head = args.slice(0, -1).join(' ')",
      "const up = segments.slice(0, segments.length - 1).join('/')",
      "const day = new Date().toISOString().slice(0, 10)",
      "const id = digest.slice(0, 12)",
      "const cut = `${text.slice(0, 80)}…`",
      'const words = "Run it once more."',
      "const tail = `and ${name} moreover`",
    ].join("\n")
    expect(getCutsIn("a.ts", text)).toEqual([])
  })
})

describe("listings of findings", () => {
  it("reads the checks, scripts, managed copies and bin", () => {
    expect(new Set(FILES.map((file) => file.split("/")[0]))).toEqual(new Set(DIRECTORIES))
    expect(FILES.length).toBeGreaterThan(300)
  })

  it("list every finding: none is cut short behind a count", () => {
    const unexcepted = CUTS.filter(
      (cut) =>
        !EXCEPTIONS.some(
          (exception) => exception.file === cut.file && cut.text.includes(exception.text),
        ),
    ).map((cut) => `${cut.file}:${String(cut.line)} (${cut.rule}): ${cut.text.slice(0, 120)}`)
    expect(unexcepted, "list every item; a bounded output takes an entry in EXCEPTIONS").toEqual([])
  })

  it("name only slices that are still there, each cut saying where the whole of it is", () => {
    const stale = EXCEPTIONS.filter(
      (exception) =>
        !CUTS.some((cut) => cut.file === exception.file && cut.text.includes(exception.text)),
    ).map((exception) => `${exception.file}: ${exception.text}`)
    expect(stale, "delete an exception whose cut is gone").toEqual([])
    const silent = EXCEPTIONS.filter(
      (exception) =>
        exception.notice !== undefined &&
        !readFileSync(path.join(ROOT, exception.file), "utf8").includes(exception.notice),
    ).map((exception) => `${exception.file}: ${String(exception.notice)}`)
    expect(silent, "a cut prints where the rest is").toEqual([])
  })

  it("have a test that asserts each cut's notice in the output it renders", () => {
    const cuts = EXCEPTIONS.filter((exception) => exception.notice !== undefined)
    expect(cuts.map((exception) => exception.file)).toEqual([
      "scripts/report/render.mjs",
      "scripts/report/render.mjs",
    ])
    const unshown = cuts
      .filter(
        (exception) =>
          exception.shownIn === undefined ||
          !readFileSync(path.join(ROOT, exception.shownIn.test), "utf8").includes(
            exception.shownIn.text,
          ),
      )
      .map((exception) => `${exception.file}: ${exception.text}`)
    expect(unshown, "name the test that asserts the notice, and keep that assertion").toEqual([])
  })
})
