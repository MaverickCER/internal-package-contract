// The doc comments of runtime/*.ts, the files a package carries as managed copies (scripts/managed-files/inspect.mjs).
// A package that re-exports one of them ships its doc comment and cannot change it, so every export has a summary,
// and every function has an `@param` for each parameter, `@returns` and a fenced `@example`. Each example is
// compiled against the real file and run, and each `console.log(...) // <value>` line has to print that value.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import ts from "typescript"
import { afterAll, describe, expect, it, vi } from "vitest"

const REPO = path.resolve(import.meta.dirname, "..")
const RUNTIME_DIR = path.join(REPO, "runtime")
const FILES = readdirSync(RUNTIME_DIR)
  .filter((name) => name.endsWith(".ts"))
  .sort()

interface Documented {
  readonly file: string
  readonly name: string
  readonly kind: "function" | "other"
  readonly params: readonly string[]
  readonly doc: ts.JSDoc | undefined
}

/** Every exported declaration of a runtime file, with the doc comment that documents it. */
function getExportsOf(file: string): Documented[] {
  const text = readFileSync(path.join(RUNTIME_DIR, file), "utf8")
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: Documented[] = []
  for (const statement of source.statements) {
    const exported = ts
      .getModifiers(statement as ts.HasModifiers)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    if (exported !== true) continue
    const doc = ts.getJSDocCommentsAndTags(statement).filter(ts.isJSDoc).at(-1)
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      found.push({
        file,
        name: statement.name.text,
        kind: "function",
        params: statement.parameters.map((parameter) => parameter.name.getText(source)),
        doc,
      })
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations)
        found.push({ file, name: declaration.name.getText(source), kind: "other", params: [], doc })
    } else {
      const name = (statement as { name?: ts.Identifier }).name?.text ?? "(unnamed)"
      found.push({ file, name, kind: "other", params: [], doc })
    }
  }
  return found
}

const ALL = FILES.flatMap(getExportsOf)
const getText = (comment: ts.JSDoc["comment"] | ts.JSDocTag["comment"]) =>
  (ts.getTextOfJSDocComment(comment) ?? "").trim()
const getTags = (item: Documented, name: string) =>
  (item.doc?.tags ?? []).filter((tag) => tag.tagName.text === name)

/** The fenced `ts` blocks of a function's `@example` tags. */
function getExamplesOf(item: Documented): string[] {
  return getTags(item, "example").flatMap((tag) =>
    [...getText(tag.comment).matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1] ?? ""),
  )
}

/** What a documented export lacks, each as `<file> <export>: <gap>`. */
function getGapsOf(item: Documented): string[] {
  const gaps: string[] = []
  const at = `${item.file} ${item.name}`
  if (getText(item.doc?.comment) === "") gaps.push(`${at}: no summary`)
  if (item.kind !== "function") return gaps
  const params = new Set(
    getTags(item, "param")
      .filter((tag) => getText(tag.comment) !== "")
      .map((tag) => (tag as ts.JSDocParameterTag).name.getText()),
  )
  for (const param of item.params)
    if (!params.has(param)) gaps.push(`${at}: no @param with text for ${param}`)
  if (!getTags(item, "returns").some((tag) => getText(tag.comment) !== ""))
    gaps.push(`${at}: no @returns with text`)
  if (getExamplesOf(item).length === 0) gaps.push(`${at}: no @example with a fenced ts block`)
  return gaps
}

describe("runtime/*.ts doc comments", () => {
  it("reads every runtime file's exports", () => {
    expect(FILES.length).toBeGreaterThan(0)
    expect(ALL.filter((item) => item.kind === "function").length).toBeGreaterThanOrEqual(17)
  })

  it("gives every export a summary, and every function its @param, @returns and fenced @example", () => {
    expect(ALL.flatMap(getGapsOf)).toEqual([])
  })
})

// The examples import from `./_ipc/<file>.js`, where a package's managed copy lives; here that path is the
// runtime file itself. They are written to a scratch folder outside the repository whose node_modules links to the
// repository's, so their imports of `typescript` and the other dev dependencies resolve as a package's do. Nothing is
// written into node_modules, which a worktree may share with another checkout.
const EXAMPLE_DIR = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-runtime-doc-examples-")))
symlinkSync(path.join(REPO, "node_modules"), path.join(EXAMPLE_DIR, "node_modules"), "junction")
afterAll(() => rmSync(EXAMPLE_DIR, { recursive: true, force: true }))

const EXAMPLES = ALL.flatMap((item) =>
  getExamplesOf(item).map((code, index) => ({
    id: `${item.name}-${String(index)}`,
    code: code.replaceAll(/\n \* ?/g, "\n").replaceAll(/^ \* ?/g, ""),
  })),
)
mkdirSync(EXAMPLE_DIR, { recursive: true })
// Node resolves an import from the file's real path, so a linked node_modules (pnpm, or a worktree that links
// another checkout's) must not send the relative import to a different copy of runtime/.
const RUNTIME_IMPORT = path
  .relative(realpathSync(EXAMPLE_DIR), realpathSync(RUNTIME_DIR))
  .split(path.sep)
  .join("/")
// Each file name leads with its position: macOS and Windows file names ignore case, and "CiJobsOptions-0" and
// "ciJobsOptions-0" would otherwise be one file.
const WRITTEN = EXAMPLES.map(({ id, code }, position) => {
  const file = path.join(EXAMPLE_DIR, `${String(position)}-${id}.ts`)
  writeFileSync(
    file,
    `${code.replaceAll('from "./_ipc/', `from "${RUNTIME_IMPORT}/`)}\nexport {}\n`,
  )
  return { id, code, file }
})

describe("runtime/*.ts @example blocks", () => {
  it("compile against the runtime files", () => {
    const config = ts.getParsedCommandLineOfConfigFile(
      path.join(REPO, "tsconfig.self.json"),
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
    )
    const program = ts.createProgram(
      WRITTEN.map(({ file }) => file),
      { ...config?.options, noEmit: true },
    )
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      // The compiler names files with `/` on every platform, so compare resolved paths, not text.
      .filter(
        (diagnostic) =>
          diagnostic.file !== undefined &&
          path.dirname(path.resolve(diagnostic.file.fileName)) === EXAMPLE_DIR,
      )
      .map(
        (diagnostic) =>
          `${path.basename(diagnostic.file?.fileName ?? "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
      )
    expect(program.getRootFileNames()).toHaveLength(WRITTEN.length)
    expect(diagnostics).toEqual([])
  }, 180_000)

  it.each(WRITTEN)("$id prints what its comments say", async ({ code, file }) => {
    const expected = [...code.matchAll(/console\.log\(.*\) \/\/ (.+)$/gm)].map((match) => match[1])
    const printed: string[] = []
    vi.spyOn(console, "log").mockImplementation((value: unknown) => {
      printed.push(JSON.stringify(value) ?? String(value))
    })
    try {
      await import(pathToFileURL(file).href)
    } finally {
      vi.restoreAllMocks()
    }
    expect(printed).toEqual(expected)
  })
})
