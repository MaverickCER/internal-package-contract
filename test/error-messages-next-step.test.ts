// Every error or problem message the CLI, the scripts and the checks can print tells the reader what to do next.
//
// The audit reads the source with the TypeScript compiler API. A message is the argument of `new <X>Error(...)`,
// of `problems.push`, `errors.push` and `failures.push`, and the `rationale` of a result whose outcome is
// "fail" or "warn". A message that states a pass is out of scope. A message is accepted when one clause of its
// literal text is an imperative ("Run ...", "Set ...") or a "See <doc>" pointer. A name in the message that the same
// file declares once as a const string, or as a template of such names, reads as its text, so a fix written once as
// a const counts wherever it is used.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const DIRECTORIES = ["scripts", "checks", "bin"]

const VERBS = [
  "Add",
  "Answer",
  "Avoid",
  "Build",
  "Change",
  "Choose",
  "Commit",
  "Create",
  "Declare",
  "Delete",
  "Disable",
  "Drop",
  "Edit",
  "Enable",
  "Ensure",
  "Extend",
  "Fix",
  "Give",
  "Install",
  "Keep",
  "Lower",
  "Make",
  "Move",
  "Name",
  "Open",
  "Pass",
  "Pick",
  "Pin",
  "Point",
  "Raise",
  "Re-run",
  "Regenerate",
  "Remove",
  "Rename",
  "Replace",
  "Restore",
  "Rerun",
  "Run",
  "Set",
  "Split",
  "Start",
  "Stop",
  "Switch",
  "Try",
  "Turn",
  "Upgrade",
  "Use",
  "Wait",
  "Write",
].join("|")

// A capitalised verb opens a sentence or a list line; a lowercase one follows `;`, `, ` or "or" and "then".
const SENTENCE_VERB = new RegExp(`(?:^|[.!?:;]\\s+|\\n\\s*(?:[-*]\\s*)?)(?:${VERBS})\\b`)
const CLAUSE_VERB = new RegExp(
  `(?:;\\s+|,\\s+(?:then\\s+)?|\\s(?:or|then|and)\\s+)(?:${VERBS.toLowerCase()})\\b`,
)
const SEE_POINTER = /(?:^|[.!?:;(]\s*)See\s+\S/

/** @returns whether any literal piece of a message tells the reader what to do. */
export function getTellsWhatToDo(pieces: readonly string[]): boolean {
  return pieces.some(
    (piece) =>
      SEE_POINTER.test(piece) || SENTENCE_VERB.test(piece.trimStart()) || CLAUSE_VERB.test(piece),
  )
}

interface Message {
  readonly file: string
  readonly line: number
  readonly pieces: string[]
}

function getSourceFiles(directory: string): string[] {
  return readdirSync(path.join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() && /\.(?:mjs|ts)$/.test(entry.name) && !/\.d\.mts$/.test(entry.name),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
}

/** @returns whether an identifier is a property's name (`a.FIX`, `{ FIX: 1 }`), which names no const. */
function getIsPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  )
}

/**
 * @returns each name the file declares once with `const`, whose value is a string or a template of such names, with
 *   the literal pieces of that value. A name declared more than once is left out: which one a use means is unknown.
 */
function getConstStrings(source: ts.SourceFile): Map<string, string[]> {
  const declared = new Map<string, ts.Expression[]>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0 &&
      node.initializer !== undefined
    ) {
      declared.set(node.name.text, [...(declared.get(node.name.text) ?? []), node.initializer])
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  const strings = new Map<string, string[]>()
  const resolve = (name: string, seen: ReadonlySet<string>): string[] | undefined => {
    const known = strings.get(name)
    if (known !== undefined) return known
    const initializers = declared.get(name)
    if (initializers?.length !== 1 || seen.has(name)) return undefined
    const [value] = initializers
    if (value === undefined) return undefined
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return [value.text]
    if (!ts.isTemplateExpression(value)) return undefined
    const pieces = [value.head.text]
    for (const span of value.templateSpans) {
      const inner = ts.isIdentifier(span.expression)
        ? resolve(span.expression.text, new Set([...seen, name]))
        : undefined
      if (inner === undefined) return undefined
      pieces.push(...inner, span.literal.text)
    }
    return pieces
  }
  for (const name of declared.keys()) {
    const pieces = resolve(name, new Set())
    if (pieces !== undefined) strings.set(name, pieces)
  }
  return strings
}

function getLiteralPieces(node: ts.Node, consts: ReadonlyMap<string, string[]>): string[] {
  const pieces: string[] = []
  const visit = (child: ts.Node): void => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child))
      pieces.push(child.text)
    else if (ts.isIdentifier(child) && !getIsPropertyName(child) && consts.has(child.text))
      pieces.push(...(consts.get(child.text) ?? []))
    else if (ts.isTemplateHead(child) || ts.isTemplateMiddle(child) || ts.isTemplateTail(child)) {
      pieces.push(child.text)
    } else if (ts.isTemplateExpression(child)) {
      pieces.push(child.head.text)
      for (const span of child.templateSpans) {
        visit(span.expression)
        pieces.push(span.literal.text)
      }
    } else ts.forEachChild(child, visit)
  }
  visit(node)
  return pieces
}

const PUSHERS = new Set(["problems", "errors", "failures"])

function collect(file: string, text = readFileSync(file, "utf8")): Message[] {
  const kind = file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
  const consts = getConstStrings(source)
  const found: Message[] = []
  const add = (node: ts.Node, argument: ts.Node): void => {
    const pieces = getLiteralPieces(argument, consts)
    if (pieces.length === 0) return
    found.push({
      file: path.relative(ROOT, file).split(path.sep).join("/"),
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      pieces,
    })
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text.endsWith("Error") &&
      node.arguments?.[0] !== undefined
    ) {
      add(node, node.arguments[0])
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "push" &&
      ts.isIdentifier(node.expression.expression) &&
      PUSHERS.has(node.expression.expression.text) &&
      node.arguments[0] !== undefined &&
      !ts.isObjectLiteralExpression(node.arguments[0]) &&
      // `problems.push(...other(label, text))` adds messages that `other` builds, and they are audited there; the
      // literals in the call are its arguments, not a message.
      !ts.isSpreadElement(node.arguments[0])
    ) {
      add(node, node.arguments[0])
    } else if (ts.isObjectLiteralExpression(node)) {
      const getProperty = (name: string) =>
        node.properties.find(
          (item): item is ts.PropertyAssignment =>
            ts.isPropertyAssignment(item) && ts.isIdentifier(item.name) && item.name.text === name,
        )
      const outcome = getProperty("outcome")?.initializer
      const rationale = getProperty("rationale")
      if (
        rationale !== undefined &&
        outcome !== undefined &&
        ts.isStringLiteralLike(outcome) &&
        (outcome.text === "fail" || outcome.text === "warn")
      ) {
        add(rationale, rationale.initializer)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const MESSAGES = DIRECTORIES.flatMap((directory) => getSourceFiles(directory)).flatMap((file) =>
  collect(file),
)

describe("getTellsWhatToDo", () => {
  it("accepts an imperative at the start of a clause", () => {
    expect(getTellsWhatToDo(["Run `npm install`."])).toBe(true)
    expect(getTellsWhatToDo(["The pin is stale. Set it to a release."])).toBe(true)
    expect(getTellsWhatToDo(["Stale; remove the file"])).toBe(true)
    expect(getTellsWhatToDo(["Name a check, or move it."])).toBe(true)
    expect(getTellsWhatToDo(["line one\n- Fix the file"])).toBe(true)
  })
  it("accepts a See pointer", () => {
    expect(getTellsWhatToDo(["The key is unknown. See docs/options.md."])).toBe(true)
  })
  it("rejects a statement of fact", () => {
    expect(getTellsWhatToDo(["package.json has no name."])).toBe(false)
    expect(getTellsWhatToDo(["The run failed", " because it timed out"])).toBe(false)
    expect(getTellsWhatToDo(["Nothing to run: use of a word is not an instruction"])).toBe(false)
  })
})

describe("a message built from a const of the same file", () => {
  const getTells = (text: string) =>
    collect(path.join(ROOT, "scripts", "probe.mjs"), text).map((message) =>
      getTellsWhatToDo(message.pieces),
    )

  it("reads the const's text, so a fix written once counts where it is used", () => {
    expect(
      getTells(
        'const FIX = "Run `npm install` and commit package-lock.json."\nproblems.push(`the lock differs. ${FIX}`)',
      ),
    ).toEqual([true])
  })

  it("reads a template made of such consts, and fails one that names no next step", () => {
    expect(
      getTells(
        'const RUN = "Run it again."\nconst FIX = `It failed. ${RUN}`\nproblems.push(`x. ${FIX}`)',
      ),
    ).toEqual([true])
    expect(getTells('const WHY = "the lock differs."\nproblems.push(`x: ${WHY}`)')).toEqual([false])
  })

  it("leaves a name declared twice, a let, a property and a value worked out at run time unread", () => {
    expect(
      getTells(
        [
          'const A = "Run it."',
          'function f() { const A = "no." }',
          'let B = "Run it."',
          'const C = String("Run it.")',
          "problems.push(`x ${A}`)",
          "problems.push(`x ${B}`)",
          "problems.push(`x ${C}`)",
          "problems.push(`x ${o.D}`, { D: 1 })",
          'const D = "Run it."',
        ].join("\n"),
      ),
    ).toEqual([false, false, false, false])
  })
})

describe("error and problem messages", () => {
  it("finds the messages of scripts, checks and bin", () => {
    expect(MESSAGES.length).toBeGreaterThan(300)
    // `bin` is read too, so a message written there is audited, but its files build no message of their own:
    // what they print comes from `scripts/`.
    expect(new Set(MESSAGES.map((message) => message.file.split("/")[0]))).toEqual(
      new Set(["scripts", "checks"]),
    )
    expect(getSourceFiles("bin").length).toBeGreaterThan(0)
  })

  it("tell the reader what to do next", () => {
    const missing = MESSAGES.filter((message) => !getTellsWhatToDo(message.pieces)).map(
      (message) =>
        `${message.file}:${String(message.line)}: ${message.pieces.join("${...}").slice(0, 100)}`,
    )
    expect(missing).toEqual([])
  })
})
