// ASVS 5.0 1.2.9: every pattern built from a value escapes it, so the value's metacharacters match only themselves.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { convertGlobToRegExp } from "../runtime/glob.js"
import { buildManifest } from "../scripts/documentation/manifest.mjs"
import { getWithoutMachine } from "../scripts/env/run.mjs"
import { escapeRegExp } from "../scripts/escape-regexp.mjs"
import { getRepinWorkflowText } from "../scripts/repin-workflows.mjs"
import { getListedCommands } from "../scripts/surface-contract/collect.js"
import { writeModelFile } from "./support/api-model.js"

const METACHARACTERS = ".*+?^$" + "{}()|[]\\/-"

describe("patterns built from a value", () => {
  it("escapes every metacharacter, so the escaped text matches itself and only itself", () => {
    const pattern = new RegExp(`^${escapeRegExp(METACHARACTERS)}$`, "u")
    expect(pattern.test(METACHARACTERS)).toBe(true)
    expect(pattern.test("a".repeat(METACHARACTERS.length))).toBe(false)
  })

  it("re-pins only the dependency named, not one its dots would match", () => {
    const sha = "a".repeat(40)
    const text = [
      "      uses: o/a.b/.github/workflows/ci.yml@main",
      "      uses: o/aXb/.github/workflows/ci.yml@main",
    ].join("\n")
    const { text: out, changed } = getRepinWorkflowText(text, "a.b", sha, "v1.0.0")
    expect(changed).toBe(1)
    expect(out).toContain(`o/a.b/.github/workflows/ci.yml@${sha} # v1.0.0`)
    expect(out).toContain("o/aXb/.github/workflows/ci.yml@main")
  })

  it("takes out only the package folder as written, whatever characters its name holds", () => {
    const root = "/w/a+b(1)"
    expect(getWithoutMachine("/w/a+b(1)/src/x.ts and /w/aab1/src/y.ts", [root], "/", false)).toBe(
      "src/x.ts and /w/aab1/src/y.ts",
    )
  })

  it("reads a help line that repeats the bin's name only when the name matches as written", () => {
    expect(getListedCommands("  my.bin run  Runs it\n  myXbin other  Does more", "my.bin")).toEqual(
      ["run"],
    )
  })

  it("matches a glob's literal characters as themselves", () => {
    expect(convertGlobToRegExp("a+b(1).ts").test("a+b(1).ts")).toBe(true)
    expect(convertGlobToRegExp("a+b(1).ts").test("aab1.ts")).toBe(false)
    expect(convertGlobToRegExp("[x]|y").test("[x]|y")).toBe(true)
  })

  it("finds a namespace re-export by its exact name, $ included", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-regexp-escape-"))
    try {
      mkdirSync(path.join(dir, "src"), { recursive: true })
      writeFileSync(
        path.join(dir, "src", "index.ts"),
        '/** Wrong. */\nexport * as aXutil from "./a.js"\n/** Right. */\nexport * as $util from "./b.js"\n',
      )
      const model = path.join(dir, ".repo-contract", "api-contract", "index", "baseline.api.json")
      mkdirSync(path.dirname(model), { recursive: true })
      const getNamespace = (name: string) => ({
        kind: "Namespace",
        name,
        releaseTag: "None",
        docComment: "",
        fileUrlPath: "src/index.ts",
        excerptTokens: [{ kind: "Content", text: `export * as ${name}` }],
        members: [],
      })
      writeModelFile(model, JSON.stringify({ members: [{ members: [getNamespace("$util")] }] }))
      const { manifest } = buildManifest(dir, { name: "p", exports: { ".": "./index.js" } })
      const entries = (manifest as { entries: { exports: { summary?: string }[] }[] }).entries
      expect(entries[0]!.exports[0]!.summary).toBe("Right.")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
