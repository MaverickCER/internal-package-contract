import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { findRegions, getLineEnding, replaceRegions } from "../scripts/generate/regions.mjs"
import { run } from "../scripts/generate/run.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-determinism-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const read = (rel: string): string => readFileSync(path.join(dir, rel), "utf8")
const MANIFEST = {
  name: "@o/demo",
  exports: { ".": "./a.js", "./build": "./b.js", "./package.json": "./package.json" },
}
const SURFACE = {
  entries: {
    ".": { source: "src/core/", environment: "isomorphic", tier: "Stable", purpose: "the runtime" },
    "./build": {
      source: "src/build/",
      environment: "Node-only",
      tier: "Stable",
      purpose: "tooling",
    },
  },
}
const DOCUMENT =
  "# Agents\n\nprose before\n\n<!-- ipc:begin entry-points -->\nold\n<!-- ipc:end entry-points -->\n\nprose after\n"
const getCrlf = (text: string) => text.replace(/\n/g, "\r\n")
const getIo = () => ({ writeOut: () => undefined, writeError: () => undefined })
const BASELINE = { semi: false, printWidth: 100, tabWidth: 2, trailingComma: "all" }
const SETTINGS = ["lf", "crlf", "cr", "auto"] as const

/** Writes the fixed input with the document's line endings and generates with a Prettier `endOfLine` setting. */
const generate = async (document: string, endOfLine: string): Promise<string> => {
  write("package.json", JSON.stringify(MANIFEST))
  write("docs/surface.json", JSON.stringify(SURFACE))
  write("AGENTS.md", document)
  expect(
    await run({
      argv: [],
      cwd: dir,
      io: getIo(),
      hooks: { formatOptions: async () => ({ ...BASELINE, endOfLine }) },
    }),
  ).toBe(0)
  return read("AGENTS.md")
}

describe("generated regions are byte-identical", () => {
  it("for a document with LF, whatever endOfLine the package's Prettier settings name", async () => {
    const outputs = new Set<string>()
    for (const setting of SETTINGS) outputs.add(await generate(DOCUMENT, setting))
    expect(outputs.size).toBe(1)
    const [text] = [...outputs]
    expect(text).not.toContain("\r")
    expect(text).toContain("| `@o/demo`")
  })
  it("for a document with CRLF: the same text as the LF document, every break a CRLF, whatever the setting", async () => {
    const lf = await generate(DOCUMENT, "lf")
    for (const setting of SETTINGS) {
      const text = await generate(getCrlf(DOCUMENT), setting)
      expect(text, setting).toBe(getCrlf(lf))
      expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/)
    }
  })
  it("again on a second run: generating twice writes nothing the second time", async () => {
    for (const document of [DOCUMENT, getCrlf(DOCUMENT)]) {
      const first = await generate(document, "auto")
      expect(
        await run({
          argv: ["--check"],
          cwd: dir,
          io: getIo(),
          hooks: { formatOptions: async () => ({ ...BASELINE }) },
        }),
      ).toBe(0)
      expect(await generate(first, "crlf")).toBe(first)
    }
  })
})

describe("getLineEnding and replaceRegions", () => {
  it("reads the document's own line ending from its first line break", () => {
    expect(getLineEnding("a\nb")).toBe("\n")
    expect(getLineEnding("a\r\nb")).toBe("\r\n")
    expect(getLineEnding("a\r\nb\nc")).toBe("\r\n")
    expect(getLineEnding("a\nb\r\n")).toBe("\n")
    expect(getLineEnding("no break")).toBe("\n")
    expect(getLineEnding("\nstarts with one")).toBe("\n")
  })
  it("writes the breaks it adds with the ending it is given", () => {
    const text = getCrlf(DOCUMENT)
    const { regions } = findRegions(text)
    const next = replaceRegions(text, regions, () => "body", "\r\n")
    expect(next).toBe(
      getCrlf(replaceRegions(DOCUMENT, findRegions(DOCUMENT).regions, () => "body")),
    )
  })
})
