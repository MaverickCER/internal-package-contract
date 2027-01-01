import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createProseCheck } from "../checks/prose.js"
import { scanProse } from "../scripts/check-prose.mjs"
import { getIsHistoryFile, getProseHistoryLines, getProseLegalLines } from "../scripts/prose.mjs"
import { getEmptyHooksPath, makeContext, makeJsonResult } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")

describe("a fence in a document", () => {
  it.each([
    ["text after other text", "a ```"],
    ["a run with a language", "```js"],
    ["a shorter run", "``"],
    ["another character", "~~~"],
  ])("is not closed by %s", (_what, line) =>
    expect(getProseHistoryLines("README.md", ["```", line, "it still reads"].join("\n"))).toEqual(
      [],
    ),
  )
  it.each(["```", "   ```", "````", "``` \t "])("is closed by %j", (line) =>
    expect(getProseHistoryLines("README.md", ["```", line, "it still reads"].join("\n"))).toEqual([
      3,
    ]),
  )
})

describe("history words in documents", () => {
  it.each([
    "It no longer reads it.",
    "It now reads it.",
    "It still reads it.",
    "Before this, it read it.",
  ])("flags %s", (text) =>
    expect(getProseHistoryLines("README.md", `fine\n${text}\n`)).toEqual([2]),
  )
  it("passes prose that states what is true, and words that only contain the flagged ones", () => {
    expect(
      getProseHistoryLines("README.md", "It reads it. Know the nowhere. A stillness. Unknown."),
    ).toEqual([])
  })
  it("does not read code spans, fences or HTML comments", () => {
    const text = ["`it now reads`", "```", "it still reads", "```", "<!-- no longer -->"].join("\n")
    expect(getProseHistoryLines("README.md", text)).toEqual([])
  })
  it("does not read the words in a web address, and reads the ones around it", () => {
    const address = "https://example.com/still-open"
    expect(getProseHistoryLines("README.md", `See [the issue](${address}).\n<${address}>`)).toEqual(
      [],
    )
    expect(
      getProseHistoryLines(
        "README.md",
        `[it now reads](${address})\n(${address}) still\n${address} now`,
      ),
    ).toEqual([1, 2, 3])
    expect(getProseHistoryLines("README.md", `no${address} longer`)).toEqual([])
  })
  it("reads Markdown documents, and not the changesets, the ASVS tables or code", () => {
    expect(getIsHistoryFile("README.md")).toBe(true)
    expect(getIsHistoryFile("docs/guide.md")).toBe(true)
    expect(getIsHistoryFile(".changeset/a.md")).toBe(false)
    expect(getIsHistoryFile("specs/asvs.md")).toBe(false)
    expect(getIsHistoryFile("specs/asvs-host.md")).toBe(false)
    expect(getIsHistoryFile("src/a.ts")).toBe(false)
  })
})

describe("legal claims in prose", () => {
  it.each([
    "It is certified.",
    "It keeps you compliant.",
    "It guarantees delivery.",
    "It is verified by a third party.",
  ])("flags %s", (text) => expect(getProseLegalLines("README.md", `${text}\n`)).toEqual([1]))
  it("flags a word with a quote mark on one side only", () => {
    expect(getProseLegalLines("README.md", '"compliant and more"\nIt is "very compliant"')).toEqual(
      [1, 2],
    )
  })
  it("passes a negation, a quotation and a code span", () => {
    expect(
      getProseLegalLines("README.md", "This is not certified, and nothing here is compliant."),
    ).toEqual([])
    expect(getProseLegalLines("README.md", 'Never read "compliant" as a claim.')).toEqual([])
    expect(getProseLegalLines("README.md", "The `compliant` flag.")).toEqual([])
    expect(getProseLegalLines("README.md", 'The word "compliant" is a claim.')).toEqual([])
    expect(
      getProseLegalLines("README.md", "“Certified” is a claim, and so is 'compliant'"),
    ).toEqual([])
  })
  it("does not read the words in a web address, and keeps what stands beside one", () => {
    const address = "HTTP://example.com/certified"
    expect(getProseLegalLines("README.md", `[rules](${address})`)).toEqual([])
    expect(
      getProseLegalLines("README.md", `${address} is 'certified'\n${address} is certified`),
    ).toEqual([2])
  })
  it("ends an address at a table cell's edge, and keeps balanced parentheses in it", () => {
    const address = "https://example.com"
    expect(
      getProseLegalLines(
        "README.md",
        [
          `| ${address}/a|certified |`,
          `${address}/a_(certified)`,
          `${address}/a_(b)_certified`,
          `(${address}/a) certified`,
          `${address}/a(certified`,
          `<${address}/a>certified`,
          `[${address}/a]certified`,
        ].join("\n"),
      ),
    ).toEqual([1, 4, 5, 6, 7])
  })
  it("leaves the punctuation after an address to its sentence", () => {
    const address = "https://example.com"
    for (const mark of [".", ";", ":", "..."])
      expect(
        getProseLegalLines("README.md", `It is not certified ${address}${mark} It is certified.`),
      ).toEqual([1])
    expect(getProseLegalLines("README.md", `Not ${address}, certified`)).toEqual([])
  })
  it("takes no negation or quote from an address", () => {
    const address = "https://example.com"
    expect(
      getProseLegalLines(
        "README.md",
        `${address}/not-this is certified\nIt is not, see ${address}/a.b, certified`,
      ),
    ).toEqual([1])
  })
  it("reads code comments too", () => {
    expect(
      getProseLegalLines("a.ts", "// it guarantees a fresh build\nconst compliant = 1\n"),
    ).toEqual([1])
  })
})

describe("scanProse: words", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "prose-words-"))
    execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], {
      cwd: root,
    })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const add = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
    execFileSync("git", ["add", file], { cwd: root })
  }

  it("lists each history and legal line with its kind, and leaves the key out when there are none", () => {
    add("README.md", "fine\nIt now works.\nIt is certified.\n")
    add(".changeset/a.md", "It no longer works.\n")
    add("src/a.ts", "// still here\n")
    expect(scanProse(root)).toEqual({
      ok: true,
      files: 3,
      findings: [],
      words: [
        { file: "README.md", line: 2, kind: "history" },
        { file: "README.md", line: 3, kind: "legal" },
      ],
    })
  })
  it("passes a clean tree", () => {
    add("README.md", "It reads it.\n")
    expect(scanProse(root)).toEqual({ ok: true, files: 1, findings: [] })
  })
  it("passes this package's own tree", () => {
    const result = scanProse(REPO_ROOT)
    expect(result).toMatchObject({ ok: true, findings: [] })
    expect((result as { words?: unknown }).words).toBeUndefined()
  })
})

describe("Prose policy: words", () => {
  const getPolicy = (value: unknown) =>
    createProseCheck().policy(makeContext(makeJsonResult(value)))

  it("fails a history line and a legal line, each naming the file and what to write instead", async () => {
    const result = await getPolicy({
      ok: true,
      files: 2,
      findings: [],
      words: [
        { file: "README.md", line: 2, kind: "history" },
        { file: "docs/a.md", line: 9, kind: "legal" },
      ],
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      [
        'Prose: 1 line(s) of documents say "no longer", "now", "still" or "before this". Write what is true of the package, not what changed or what holds for now:',
        "- README.md:2",
        'Prose: 1 line(s) say "certified", "compliant", "guarantees" or "verified by a third party". Write what the package checks or follows instead, such as "defaults follow <source>":',
        "- docs/a.md:9",
      ].join("\n"),
    )
  })
  it("lists a dash together with a word, so one run names every fix", async () => {
    const result = await getPolicy({
      ok: true,
      files: 1,
      findings: [{ file: "a.md", line: 1 }],
      words: [{ file: "a.md", line: 2, kind: "history" }],
    })
    expect(result.rationale).toContain("em-dash")
    expect(result.rationale).toContain("- a.md:2")
  })
})
