// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Every import in a shipped @example names something its module really exports. A renamed export leaves the example's
// call and its import out of step without failing a build: the example is a comment. The import lines of every
// ```ts and ```js example in the files this package publishes are compiled against the package as a consumer installs
// it (its `exports`), and against the shipped file a relative import names. Examples in template/ are the consumer's
// own code, checked by the scaffold's typecheck test, and are left out here. No example may mark a deliberate type
// error with `// @ts-expect-error`: TypeScript reads it in a doc comment as a tag, which test/tsdoc-tags.test.ts
// refuses, so every example compiles as written.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const PACKAGE = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  name: string
  files: string[]
}
const CODE = /\.(?:d\.mts|mts|mjs|ts|js)$/u
const TEMPS: string[] = []
afterAll(() => {
  for (const temp of TEMPS) rmSync(temp, { recursive: true, force: true })
})

/** The code files `files` publishes, outside template/ and fixtures, relative to ROOT. */
function listShippedCode(): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    const abs = path.join(ROOT, rel)
    if (statSync(abs).isDirectory()) {
      for (const name of readdirSync(abs))
        if (name !== "node_modules" && name !== "fixtures") walk(path.posix.join(rel, name))
    } else if (CODE.test(rel)) out.push(rel)
  }
  for (const entry of PACKAGE.files)
    if (!entry.startsWith("!") && !entry.startsWith("template")) walk(entry)
  return out.sort()
}

type ExampleImport = { file: string; line: number; text: string }

/** The import statements of every ```ts / ```js block after an @example tag in `text`, with their line numbers. */
function getExampleImports(file: string, text: string): ExampleImport[] {
  const lines = text.split("\n").map((line) => line.replace(/^\s*\*\s?/u, ""))
  const found: ExampleImport[] = []
  let inExample = false
  let inFence = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (/@example\b/u.test(line)) inExample = true
    else if (inExample && /^```(?:ts|js|typescript|javascript)?\s*$/u.test(line.trim()) && !inFence)
      inFence = true
    else if (inFence && line.trim() === "```") {
      inFence = false
      inExample = false
    } else if (inFence && /^import\b/u.test(line.trim())) {
      let statement = line.trim()
      const start = index
      while (
        !/\bfrom\s+["'][^"']+["']/u.test(statement) &&
        !/^import\s+["']/u.test(statement) &&
        index + 1 < lines.length
      )
        statement += ` ${lines[++index]!.trim()}`
      found.push({ file, line: start + 1, text: statement })
    }
  }
  return found
}

/** Every ```ts / ```js block after an @example tag in `text` that holds a `@ts-expect-error` (none may), with its first line. */
function getExpectErrorBlocks(file: string, text: string): ExampleImport[] {
  const lines = text.split("\n").map((line) => line.replace(/^\s*\*\s?/u, ""))
  const found: ExampleImport[] = []
  let inExample = false
  let block: string[] | undefined
  let start = 0
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (block === undefined && /@example\b/u.test(line)) inExample = true
    else if (
      inExample &&
      block === undefined &&
      /^```(?:ts|js|typescript|javascript)?\s*$/u.test(line.trim())
    ) {
      block = []
      start = index + 2
    } else if (block !== undefined && line.trim() === "```") {
      if (block.some((code) => code.includes("@ts-expect-error")))
        found.push({ file, line: start, text: block.join("\n") })
      block = undefined
      inExample = false
    } else if (block !== undefined) block.push(line)
  }
  return found
}

/** A path as an import names it: with `/`, because a backslash in a string escapes. */
const getImportPath = (file: string) => file.split(path.sep).join("/")

/** The specifier rewritten so the scratch project resolves it as the example means it. */
function getResolvedSpecifier(file: string, specifier: string): string {
  const vendored = /^\.\/_ipc\/([\w-]+)\.js$/u.exec(specifier)
  if (vendored) return getImportPath(path.join(ROOT, "runtime", `${vendored[1]!}.ts`))
  if (specifier.startsWith("."))
    return getImportPath(path.resolve(ROOT, path.dirname(file), specifier))
  return specifier
}

/**
 * Compiles the given example imports, one scratch module each, and returns every diagnostic in those modules as
 * `file:line: TScode message`.
 */
function compileImports(imports: readonly ExampleImport[]): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-example-imports-"))
  TEMPS.push(dir)
  const modules = path.join(dir, "node_modules")
  mkdirSync(path.join(modules, "@maverickcer"), { recursive: true })
  symlinkSync(ROOT, path.join(modules, ...PACKAGE.name.split("/")), "junction")
  for (const dependency of ["typescript", "repo-contract", "@types"])
    symlinkSync(
      path.join(ROOT, "node_modules", dependency),
      path.join(modules, dependency),
      "junction",
    )
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "example-imports", type: "module" }),
  )
  const where = new Map<string, ExampleImport>()
  const files = imports.map((entry, index) => {
    const rewritten = entry.text.replace(
      /(\bfrom\s+|^import\s+)(["'])([^"']+)\2/gmu,
      (_all, lead: string, quote: string, spec: string) =>
        `${lead}${quote}${getResolvedSpecifier(entry.file, spec)}${quote}`,
    )
    const name = path.join(dir, `example-${String(index)}.ts`)
    writeFileSync(name, `${rewritten}\nexport {}\n`)
    where.set(name, entry)
    return name
  })
  const program = ts.createProgram(files, {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2023,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    allowImportingTsExtensions: true,
    types: ["node"],
  })
  return files.flatMap((name) => {
    const source = program.getSourceFile(name)
    const entry = where.get(name)!
    if (source === undefined) return [`${entry.file}:${String(entry.line)}: not compiled`]
    return [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ].map(
      (diagnostic) =>
        `${entry.file}:${String(entry.line)}: TS${String(diagnostic.code)} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    )
  })
}

describe("the import lines of shipped @example blocks", () => {
  const imports = listShippedCode().flatMap((file) =>
    getExampleImports(file, readFileSync(path.join(ROOT, file), "utf8")),
  )

  it("finds the examples' imports", () => {
    // The shipped examples import from the package's subpaths and from vendored runtime files; a reader that found
    // none would pass the next test for nothing.
    expect(imports.length).toBeGreaterThan(100)
    expect(imports.some((entry) => entry.text.includes(`"${PACKAGE.name}/benchmark"`))).toBe(true)
    expect(imports.some((entry) => entry.text.includes("./_ipc/"))).toBe(true)
  })

  it(
    "all compile: every imported name is exported where the example says",
    { timeout: 120_000 },
    () => {
      const problems = compileImports(imports)
      expect(problems, problems.join("\n")).toEqual([])
    },
  )

  const blocks = listShippedCode().flatMap((file) =>
    getExpectErrorBlocks(file, readFileSync(path.join(ROOT, file), "utf8")),
  )

  it("has no example that marks a deliberate error with @ts-expect-error, which a doc comment reads as a tag", () => {
    expect(blocks.map((block) => `${block.file}:${String(block.line)}`)).toEqual([])
  })

  it(
    "fails on an example that imports a renamed export by its old name (the guard can fail)",
    { timeout: 120_000 },
    () => {
      const file = "scripts/benchmark/kit/run.d.mts"
      const real = getExampleImports(file, readFileSync(path.join(ROOT, file), "utf8"))
      const stale = real.map((entry) => ({
        ...entry,
        text: entry.text.replace("getGeneratedBy", "generatedBy"),
      }))
      expect(stale.some((entry) => entry.text.includes("{ generatedBy }"))).toBe(true)
      const problems = compileImports(stale)
      expect(
        problems.some(
          (problem) => /: TS(?:2305|2724) /u.test(problem) && problem.includes("generatedBy"),
        ),
      ).toBe(true)
    },
  )
})
