import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { format } from "prettier"
import { describe, expect, it } from "vitest"
import baseline from "../prettier.config.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** Reads an EditorConfig file into its sections: the glob of each `[section]` and its `key = value` pairs. */
function getSections(text: string): Map<string, Record<string, string>> {
  const found = new Map<string, Record<string, string>>()
  let current: Record<string, string> | undefined
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue
    const heading = /^\[(.+)\]$/.exec(line)
    if (heading?.[1] !== undefined) {
      current = {}
      found.set(heading[1], current)
      continue
    }
    const pair = /^([^=]+?)\s*=\s*(.+)$/.exec(line)
    if (pair?.[1] !== undefined && pair[2] !== undefined) {
      const target = current ?? found.get("") ?? found.set("", {}).get("") ?? {}
      target[pair[1].toLowerCase()] = pair[2].toLowerCase()
    }
  }
  return found
}

const EDITORCONFIG = getSections(readFileSync(path.join(ROOT, "template/editorconfig"), "utf8"))
const ALL = EDITORCONFIG.get("*") ?? {}

describe("the template's .editorconfig and the Prettier baseline the template ships", () => {
  it("ships a Prettier config that only extends the baseline, so the baseline is what a package formats with", () => {
    const shipped = readFileSync(path.join(ROOT, "template/package/prettier.config.mjs"), "utf8")
    expect(shipped).toContain(
      'import baseline from "@maverickcer/internal-package-contract/prettier"',
    )
    expect(shipped).toContain("export default { ...baseline }")
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      exports: Record<string, string>
    }
    expect(manifest.exports["./prettier"]).toBe("./prettier.config.mjs")
  })

  it("is the root file and applies its settings to every file", () => {
    expect(EDITORCONFIG.get("")).toEqual({ root: "true" })
    expect(Object.keys(ALL).sort()).toEqual([
      "charset",
      "end_of_line",
      "indent_size",
      "indent_style",
      "insert_final_newline",
      "trim_trailing_whitespace",
    ])
  })

  it("indents with spaces, as many as Prettier's tabWidth, when Prettier does not use tabs", () => {
    expect(baseline.useTabs).toBe(false)
    expect(ALL["indent_style"]).toBe("space")
    expect(ALL["indent_size"]).toBe(String(baseline.tabWidth))
  })

  it("ends lines as Prettier's endOfLine does", () => {
    expect(ALL["end_of_line"]).toBe(baseline.endOfLine)
  })

  it("asks for what Prettier always writes: a final newline, UTF-8, no trailing whitespace", () => {
    expect(ALL["insert_final_newline"]).toBe("true")
    expect(ALL["charset"]).toBe("utf-8")
    expect(ALL["trim_trailing_whitespace"]).toBe("true")
  })

  it("relaxes only Markdown's trailing whitespace and leaves a tab to Makefile, which Prettier does not format", () => {
    expect([...EDITORCONFIG.keys()].sort()).toEqual(["", "*", "*.md", "Makefile"])
    expect(EDITORCONFIG.get("*.md")).toEqual({ trim_trailing_whitespace: "false" })
    expect(EDITORCONFIG.get("Makefile")).toEqual({ indent_style: "tab" })
  })

  it("agrees with what Prettier writes for a messy file", async () => {
    const messy = "export const a = {\r\n\tb:   1,  \r\n\tc: [1,2]   }"
    const out = await format(messy, { ...baseline, parser: "typescript" })
    expect(out).toBe("export const a = {\n  b: 1,\n  c: [1, 2],\n}\n")
    expect(out.endsWith("\n")).toBe(true)
    expect(out).not.toMatch(/[ \t]+\n/)
    expect(out).not.toContain("\r")
    expect(out).not.toContain("\t")
  })
})
