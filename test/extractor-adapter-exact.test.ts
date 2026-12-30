import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { Extractor } from "@microsoft/api-extractor"
import { runApiExtractorForTarget } from "../scripts/api-contract/extractor-adapter.js"
import { readApi } from "../scripts/benchmark/coverage/scan.mjs"
import { parseDocComment } from "../scripts/documentation/manifest.mjs"

const TSC = path.join(
  path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin/tsc",
)

const ROOTS: string[] = []
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true })
})
afterEach(() => vi.restoreAllMocks())

function makeRoot(source: string) {
  const root = mkdtempSync(path.join(tmpdir(), "ipc-extractor-"))
  ROOTS.push(root)
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  write("package.json", JSON.stringify({ name: "fx", version: "1.0.0", type: "module" }))
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        declaration: true,
        emitDeclarationOnly: true,
        outDir: "dist/.dts",
        rootDir: "src",
        skipLibCheck: true,
      },
      include: ["src"],
    }),
  )
  const compile = (text: string) => {
    write("src/index.ts", text)
    execFileSync(process.execPath, [TSC, "-p", "tsconfig.json"], { cwd: root, stdio: "ignore" })
  }
  compile(source)
  return { root, compile }
}

const TARGET = { name: "index", mainEntryPointFilePath: "dist/.dts/index.d.ts" }

describe("runApiExtractorForTarget()", { timeout: 120_000 }, () => {
  it("writes the Doc Model, the declaration rollup and the API report under the target's own folder", () => {
    const { root } = makeRoot("/** @public */\nexport function f(): void {}\n")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const result = runApiExtractorForTarget(root, TARGET)
    const outDir = path.join(root, ".repo-contract", "api-contract", "index")
    expect(result).toMatchObject({
      succeeded: true,
      errorCount: 0,
      apiJsonFilePath: path.join(outDir, "current.api.json"),
      dtsRollupFilePath: path.join(outDir, "current.d.ts"),
      apiReportFilePath: path.join(outDir, "current.api.md"),
    })
    for (const file of ["current.api.json", "current.d.ts", "current.api.md"])
      expect(existsSync(path.join(outDir, file)), file).toBe(true)
  })

  it("keeps the standard's own tags in the Doc Model without a tsdoc.json, and reports nothing about them", () => {
    const { root } = makeRoot(
      [
        "/**",
        " * Does f.",
        " * @error E.ONE - Went wrong.",
        " * @legalConsiderations",
        " * - Data it touches: none.",
        " * @tradeoffs",
        " * - Faster, more memory.",
        " * @public",
        " */",
        "export function f(): void {}",
        "",
      ].join("\n"),
    )
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const result = runApiExtractorForTarget(root, TARGET)
    const messages = stderr.mock.calls.map(([text]) => String(text)).join("")
    expect(messages).not.toContain("tsdoc-undefined-tag")
    expect(result).toMatchObject({ succeeded: true, errorCount: 0, warningCount: 0 })
    const docComment = String(
      JSON.parse(readFileSync(result.apiJsonFilePath, "utf8")).members[0].members[0].docComment,
    )
    // The tags are defined (config/api-extractor-tsdoc.json), so API Extractor parses each as a block and writes its
    // text on the lines after the tag; the documentation manifest reads the code and message from either form.
    for (const tag of ["@error", "@legalConsiderations", "@tradeoffs"])
      expect(docComment).toContain(tag)
    expect(parseDocComment(docComment)).toMatchObject({
      errors: [{ code: "E.ONE", message: "Went wrong." }],
      legalConsiderations: "- Data it touches: none.",
      tradeoffs: "- Faster, more memory.",
    })
  })

  it("reads its tags from this package's TSDoc file, not a tsdoc.json in the project that limits them", () => {
    const { root } = makeRoot(
      [
        "/**",
        " * Adds one.",
        " * @param n - a number.",
        " * @returns the number plus one.",
        " * @error E.ONE - Went wrong.",
        " * @legalConsiderations",
        " * - Data it touches: none.",
        " * @tradeoffs",
        " * - Faster, more memory.",
        " * @public",
        " */",
        "export function addOne(n: number): number {",
        "  return n + 1",
        "}",
        "/**",
        " * For this package's own tests.",
        " * @internal",
        " */",
        "export function _reset(): void {}",
        "",
      ].join("\n"),
    )
    // A tsdoc.json whose supportForTags names only two tags makes every other tag unsupported to API Extractor:
    // measured on API Extractor 7.61.2 (this repository's lock) and on 7.60.1.
    writeFileSync(
      path.join(root, "tsdoc.json"),
      JSON.stringify({
        $schema: "https://developer.microsoft.com/json-schemas/tsdoc/v0/tsdoc.schema.json",
        tagDefinitions: [
          { tagName: "@legalConsiderations", syntaxKind: "block" },
          { tagName: "@tradeoffs", syntaxKind: "block" },
        ],
        supportForTags: { "@legalConsiderations": true, "@tradeoffs": true },
      }),
    )
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const result = runApiExtractorForTarget(root, TARGET)
    const messages = stderr.mock.calls.map(([text]) => String(text)).join("")
    expect(messages).not.toMatch(/not supported|tsdoc-undefined-tag|tsdoc-unsupported/u)
    expect(result).toMatchObject({ succeeded: true, errorCount: 0, warningCount: 0 })
  })

  it("keeps every API Extractor message on stderr, prefixed, and off stdout", () => {
    const { root } = makeRoot("/** @public */\nexport function f(): void {}\n")
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    runApiExtractorForTarget(root, TARGET)
    const written = stderr.mock.calls.map(([chunk]) => String(chunk))
    expect(written.length).toBeGreaterThan(0)
    for (const line of written) expect(line).toMatch(/^\[api-extractor\] .+\n$/)
    expect(written.join("")).toContain('[api-extractor] Missing documentation for "f".\n')
    expect(stdout).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it("overwrites an earlier report instead of failing on the difference, as a local build does", () => {
    const { root, compile } = makeRoot("/** @public */\nexport function f(): void {}\n")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    expect(runApiExtractorForTarget(root, TARGET).succeeded).toBe(true)
    compile(
      "/** @public */\nexport function f(): void {}\n/** @public */\nexport function g(): void {}\n",
    )
    const second = runApiExtractorForTarget(root, TARGET)
    expect(second.succeeded).toBe(true)
    expect(second.errorCount).toBe(0)
  })

  it("removes the last run's current.api.json and current.d.ts first, so a failed run leaves the baseline to read", () => {
    const { root } = makeRoot("/** @public */\nexport function f(): void {}\n")
    const outDir = path.join(root, ".repo-contract", "api-contract", "index")
    mkdirSync(outDir, { recursive: true })
    const baseline = { kind: "Package", members: [{ kind: "EntryPoint", members: [] }] }
    writeFileSync(path.join(outDir, "baseline.api.json"), JSON.stringify(baseline))
    for (const file of ["current.api.json", "current.d.ts"])
      writeFileSync(path.join(outDir, file), "stale")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const missing = { name: "index", mainEntryPointFilePath: "dist/.dts/missing.d.ts" }
    expect(() => runApiExtractorForTarget(root, missing)).toThrow()
    for (const file of ["current.api.json", "current.d.ts"])
      expect(existsSync(path.join(outDir, file)), file).toBe(false)
    expect(readApi(root).targets).toEqual([{ model: baseline }])
  })

  it("removes what a run wrote when it reports errors, or throws after writing", () => {
    const { root } = makeRoot("/** @public */\nexport function f(): void {}\n")
    const outDir = path.join(root, ".repo-contract", "api-contract", "index")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const writeOutputs = () => {
      mkdirSync(outDir, { recursive: true })
      for (const file of ["current.api.json", "current.d.ts"])
        writeFileSync(path.join(outDir, file), "written by this run")
    }
    const invoke = vi.spyOn(Extractor, "invoke")
    invoke.mockImplementation(() => {
      writeOutputs()
      return { succeeded: false, errorCount: 1, warningCount: 0 } as ReturnType<
        typeof Extractor.invoke
      >
    })
    expect(runApiExtractorForTarget(root, TARGET)).toMatchObject({
      succeeded: false,
      errorCount: 1,
    })
    for (const file of ["current.api.json", "current.d.ts"])
      expect(existsSync(path.join(outDir, file)), `reported errors: ${file}`).toBe(false)
    invoke.mockImplementation(() => {
      writeOutputs()
      throw new Error("failed after writing")
    })
    expect(() => runApiExtractorForTarget(root, TARGET)).toThrow("failed after writing")
    for (const file of ["current.api.json", "current.d.ts"])
      expect(existsSync(path.join(outDir, file)), `threw: ${file}`).toBe(false)
  })

  it("keeps nothing an earlier run left, even from a successful run that writes nothing itself", () => {
    const { root } = makeRoot("/** @public */\nexport function f(): void {}\n")
    const outDir = path.join(root, ".repo-contract", "api-contract", "index")
    mkdirSync(outDir, { recursive: true })
    for (const file of ["current.api.json", "current.d.ts"])
      writeFileSync(path.join(outDir, file), "left by an earlier run")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    vi.spyOn(Extractor, "invoke").mockReturnValue({
      succeeded: true,
      errorCount: 0,
      warningCount: 0,
    } as ReturnType<typeof Extractor.invoke>)
    expect(runApiExtractorForTarget(root, TARGET).succeeded).toBe(true)
    for (const file of ["current.api.json", "current.d.ts"])
      expect(existsSync(path.join(outDir, file)), file).toBe(false)
  })

  it("writes the same files again on a second run of unchanged code, so a committed current.* stays unchanged", () => {
    const { root } = makeRoot("/** @public */\nexport function f(a: string, b: number): void {}\n")
    const outDir = path.join(root, ".repo-contract", "api-contract", "index")
    vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const read = () =>
      ["current.api.json", "current.d.ts"].map((file) =>
        readFileSync(path.join(outDir, file), "utf8"),
      )
    runApiExtractorForTarget(root, TARGET)
    const first = read()
    expect(runApiExtractorForTarget(root, TARGET).succeeded).toBe(true)
    expect(read()).toEqual(first)
  })
})
