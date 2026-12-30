import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { AsvsMap, AsvsRow } from "../scripts/asvs/guard.mjs"
import {
  END,
  HEADING,
  LINE,
  START,
  renderAll,
  renderBlock,
  renderHostList,
  renderMap,
  renderReadme,
} from "../scripts/asvs/render.mjs"

// What the renderer writes for a map of a few rows: cell text, code spans, the README block's place and the files.

const ROW: AsvsRow = {
  id: "v5.0.0-1.1.1",
  level: 1,
  chapter: "V1 Encoding",
  text: "Verify a thing.",
  applicability: "applies",
  status: "met",
}
const getMap = (rows: AsvsRow[], over: Partial<AsvsMap> = {}): AsvsMap => ({
  standard: "OWASP ASVS",
  version: "5.0.0",
  source: "https://example.com/asvs.json",
  read: "2026-01-01",
  expected: { "1": rows.length, "2": 0, "3": 0 },
  idsByLevel: { "1": rows.map((row) => row.id), "2": [], "3": [] },
  rows,
  ...over,
})
/** The cells of the one table row that starts with the id. */
const getCells = (text: string) =>
  (text.split("\n").find((line) => line.startsWith(`| ${ROW.id} `)) ?? "")
    .slice(2, -2)
    .split(/ +\| /u)
    .map((cell) => cell.trim())
const getRowCells = (over: Partial<AsvsRow>) => getCells(renderMap(getMap([{ ...ROW, ...over }])))

describe("a table cell", () => {
  it("joins lines with one space, whatever white space is around the break", () => {
    expect(getRowCells({ text: "a \n  b\nc" })[3]).toBe("a b c")
  })

  it("escapes a pipe, a star, a backslash, and an underscore run at a word edge only", () => {
    expect(getRowCells({ text: "a*b \\ c" })[3]).toBe("a\\*b \\\\ c")
    expect(getRowCells({ text: "_a b_c d_" })[3]).toBe("\\_a b_c d\\_")
    expect(getRowCells({ text: "a ___ b" })[3]).toBe("a \\___ b")
    expect(renderMap(getMap([{ ...ROW, text: "a|b" }]))).toContain("| a\\|b ")
  })

  it("writes a pointer as a code span longer than any backtick run in it, padded at a backtick edge", () => {
    const getPointer = (pointer: string) =>
      getRowCells({ applicability: "consumer", status: "consumer", pointer })[4]
    expect(getPointer("a")).toBe("`a`")
    expect(getPointer("a``b")).toBe("```a``b```")
    expect(getPointer("`a")).toBe("`` `a ``")
    expect(getPointer("a`")).toBe("`` a` ``")
    expect(
      renderMap(
        getMap([{ ...ROW, applicability: "consumer", status: "consumer", pointer: "a|b" }]),
      ),
    ).toContain("| `a\\|b` ")
  })

  it("leaves the evidence of a row that names none empty, and puts a note after what is there", () => {
    expect(getRowCells({})[4]).toBe("")
    expect(getRowCells({ note: "n" })).toEqual([ROW.id, "applies", "met", ROW.text, "n", ""])
    expect(renderMap(getMap([{ ...ROW, note: "n" }]))).toContain("| n ")
    expect(renderMap(getMap([{ ...ROW, note: "n" }]))).not.toContain("|  n")
    expect(getRowCells({ evidence: [{ doc: "GUIDE.md", heading: "Use" }], note: "n" })[4]).toBe(
      '`GUIDE.md` "Use" n',
    )
  })

  it("adds the four answers to a host row's reason, those given, and to no other row", () => {
    const answers = { thing: "T.", option: "O.", listener: "L.", value: "V." }
    const over = { applicability: "not applicable", status: "not applicable" } as const
    expect(getRowCells({ ...over, scope: "host", reason: "R.", answers })[4]).toBe("R. T. O. L. V.")
    expect(getRowCells({ ...over, scope: "none", reason: "R.", answers })[4]).toBe("R.")
    expect(getRowCells({ ...over, scope: "host", reason: "R." })[4]).toBe("R.")
  })
})

describe("the generated files", () => {
  it("list a level's host rows only when it has some, and end with one line break", () => {
    const host: AsvsRow = {
      ...ROW,
      level: 2,
      applicability: "not applicable",
      status: "not applicable",
      scope: "host",
      reason: "R.",
    }
    expect(renderHostList(getMap([ROW, host]))).toBe(
      [
        "# Requirements your application meets itself",
        "",
        "This file is generated from `specs/asvs.json` by `npm run asvs:render`. Do not edit it by hand.",
        "",
        "The package has no part in the flow of these OWASP ASVS 5.0.0 requirements. They are not counted as met or covered: they are your application's duty.",
        "",
        "## Level 2",
        "",
        "| Id           | Requirement     | Why the package has no part |",
        "| ------------ | --------------- | --------------------------- |",
        "| v5.0.0-1.1.1 | Verify a thing. | R.                          |",
        "",
      ].join("\n"),
    )
    expect(renderHostList(getMap([ROW]))).toMatch(/your application's duty\.\n$/u)
    expect(renderMap(getMap([ROW]))).toMatch(/[^\n]\n$/u)
  })
})

describe("the README block", () => {
  it("states Level 1 unless told the gate fails, and then says what is open instead", () => {
    const block = renderBlock(getMap([ROW]))
    expect(block.split("\n").slice(0, 5)).toEqual([
      START,
      "",
      LINE,
      "",
      "This covers the package's own code. Your application must meet 0 further Level 1 requirements itself: [the list](specs/asvs-host.md).",
    ])
    expect(
      renderBlock(getMap([ROW]), false)
        .split("\n")
        .slice(0, 4),
    ).toEqual([START, "", "Level 1 is not complete: the open rows are listed in the map.", ""])
  })

  it("links the host list beside the map's own link, or where the map says it is", () => {
    const mapUrl = "https://example.com/asvs.md/specs/asvs.md"
    expect(renderBlock(getMap([ROW], { mapUrl }))).toContain(
      "[the list](https://example.com/asvs.md/specs/asvs-host.md)",
    )
    expect(renderBlock(getMap([ROW], { mapUrl, hostUrl: "https://example.com/h" }))).toContain(
      "[the list](https://example.com/h)",
    )
  })

  it("replaces the block between its markers, also when the README opens with it", () => {
    expect(renderReadme(`a\n${START}old${END}\nb`, "NEW")).toBe("a\nNEW\nb")
    expect(renderReadme(`${START}old${END}b`, "NEW")).toBe("NEWb")
    expect(renderReadme(`a${END}b${START}old${END}c`, "NEW")).toBe(`a${END}bNEWc`)
  })

  it("goes under the heading when a marker is missing, and says to add the heading when that is too", () => {
    for (const extra of ["", START, END, `${END}${START}`])
      expect(renderReadme(`# A\n\n${HEADING}\n\ntext${extra}\n`, "NEW")).toBe(
        `# A\n\n${HEADING}\n\nNEW\n\ntext${extra}\n`,
      )
    expect(() => renderReadme("# A\n", "NEW")).toThrow(
      new Error(`README.md has no "${HEADING}" heading. Add that heading.`),
    )
  })
})

describe("renderAll()", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "ipc-asvs-render-"))
    mkdirSync(path.join(root, "specs.json"))
    writeFileSync(path.join(root, "README.md"), `# A\n\n${HEADING}\n`)
    writeFileSync(path.join(root, "GUIDE.md"), "# Guide\n\n## Use\n")
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const MET: AsvsRow = { ...ROW, evidence: [{ doc: "GUIDE.md", heading: "Use" }] }
  const map = "specs.json/asvs.json"
  const NAMES = ["specs.json/asvs.md", "specs.json/asvs-host.md"].map((file) =>
    path.normalize(file),
  )
  const put = (data: AsvsMap) => writeFileSync(path.join(root, map), JSON.stringify(data))
  const read = (file: string) => readFileSync(path.join(root, file), "utf8")

  it("compares without writing unless told to write, then finds nothing stale", () => {
    const data = getMap([MET])
    put(data)
    const readme = read("README.md")
    expect(renderAll({ root, map })).toEqual({ problems: [], stale: [...NAMES, "README.md"] })
    expect(readdirSync(path.join(root, "specs.json"))).toEqual(["asvs.json"])
    expect(read("README.md")).toBe(readme)

    expect(renderAll({ root, map, write: true }).stale).toEqual([...NAMES, "README.md"])
    expect(read("specs.json/asvs.md")).toBe(renderMap(data))
    expect(read("specs.json/asvs-host.md")).toBe(renderHostList(data))
    expect(read("README.md")).toBe(renderReadme(readme, renderBlock(data, true)))
    expect(renderAll({ root, map })).toEqual({ problems: [], stale: [] })

    writeFileSync(path.join(root, "specs.json/asvs.md"), "edited by hand")
    expect(renderAll({ root, map }).stale).toEqual(NAMES.slice(0, 1))
  })

  it("keeps the Level 1 line out of the README while a Level 1 row fails", () => {
    put(getMap([{ ...MET, status: "partial", gap: "g", next: "n" }]))
    expect(renderAll({ root, map, write: true }).problems).toEqual([
      "v5.0.0-1.1.1: Level 1 row is partial",
    ])
    expect(read("README.md")).not.toContain(LINE)
    expect(read("README.md")).toContain("Level 1 is not complete")
    expect(existsSync(path.join(root, "specs"))).toBe(false)
  })
})
