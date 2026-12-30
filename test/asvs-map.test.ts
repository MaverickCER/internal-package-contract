import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"

import {
  getAllProblems,
  claimWordsIn,
  getPercentages,
  getLevel1Failures,
  mapProblems,
  getRowProblems,
} from "../scripts/asvs/guard.mjs"
import type { AsvsMap } from "../scripts/asvs/guard.mjs"
import {
  END,
  LINE,
  START,
  renderAll,
  renderBlock,
  renderHostList,
  renderMap,
} from "../scripts/asvs/render.mjs"

// The ASVS map of this package, read as the guard reads it. The public Level 1 line is allowed only while this passes.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")
const MAP = JSON.parse(read("specs/asvs.json")) as AsvsMap
const ID = /^v5\.0\.0-\d+\.\d+\.\d+$/

/** The README block, markers included, or undefined when the README has none. */
function getReadmeBlock(): string | undefined {
  const readme = read("README.md")
  const start = readme.indexOf(START)
  const end = readme.indexOf(END)
  return start === -1 || end < start ? undefined : readme.slice(start, end + END.length)
}

describe("the ASVS map", () => {
  it("names the standard, the version, the source and the date it was read", () => {
    expect(MAP.standard).toBe("OWASP ASVS")
    expect(MAP.version).toBe("5.0.0")
    expect(MAP.source).toMatch(/^https:\/\/raw\.githubusercontent\.com\/OWASP\/ASVS\//)
    expect(MAP.read).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it("holds all 345 requirements of ASVS 5.0.0 once, 70 at Level 1, 183 at Level 2 and 92 at Level 3", () => {
    expect(mapProblems(MAP)).toEqual([])
    expect(MAP.rows).toHaveLength(345)
    expect(MAP.rows.filter((row) => !ID.test(row.id))).toEqual([])
    for (const [level, expected] of [
      [1, 70],
      [2, 183],
      [3, 92],
    ] as const) {
      expect(MAP.rows.filter((row) => row.level === level)).toHaveLength(expected)
      expect(MAP.idsByLevel[String(level)]).toHaveLength(expected)
    }
  })

  it("gives every row the requirement text and the chapter the standard gives it", () => {
    for (const row of MAP.rows) {
      expect(row.text.length, row.id).toBeGreaterThan(20)
      expect(row.chapter, row.id).toMatch(/^V\d+ \S/)
    }
  })

  it("has no problem in any row: evidence that exists, a pointer, a reason, a gap and a next step", () => {
    expect(getAllProblems(MAP, ROOT)).toEqual([])
  })

  it("backs every Level 1 row that is met with at least one test or document that exists", () => {
    const applying = MAP.rows.filter((row) => row.level === 1 && row.status === "met")
    expect(applying.length).toBeGreaterThan(10)
    for (const row of applying) {
      expect(row.evidence?.length ?? 0, row.id).toBeGreaterThan(0)
      expect(getRowProblems(row, ROOT), row.id).toEqual([])
    }
  })

  it("gives every Level 1 row that is not met a pointer or a reason", () => {
    const others = MAP.rows.filter((row) => row.level === 1 && row.applicability !== "applies")
    expect(others.length).toBeGreaterThan(10)
    for (const row of others) {
      expect(row.applicability === "consumer" ? row.pointer : row.reason, row.id).toBeTruthy()
    }
  })

  it("names a gap and a next step on every row that is partial or planned", () => {
    for (const row of MAP.rows) {
      const open = row.status === "partial" || row.status === "planned"
      // An open row says what is missing and what comes next; a closed one carries neither.
      expect(Boolean(row.gap), row.id).toBe(open)
      expect(Boolean(row.next), row.id).toBe(open)
    }
  })

  it("keeps the generated map file equal to what the JSON renders", () => {
    expect(read("specs/asvs.md")).toBe(renderMap(MAP))
  })

  it("keeps the README block equal to what the JSON renders, with the Level 1 line only while no Level 1 row fails", () => {
    const failures = getLevel1Failures(MAP, ROOT)
    expect(getReadmeBlock()).toBe(renderBlock(MAP, failures.length === 0))
    if (failures.length === 0) expect(read("README.md")).toContain(LINE)
    else expect(read("README.md")).not.toContain(LINE)
    expect(renderAll({ root: ROOT }).stale).toEqual([])
  })

  it("shows each level's share in the README block, with Level 2 at the 80% target", () => {
    const figures = getPercentages(MAP)
    const block = renderBlock(MAP)
    for (const level of [1, 2]) {
      expect(block).toContain(
        `Level ${level}: ${figures[level]?.covered} of ${figures[level]?.applicable} applicable rows covered (${figures[level]?.coveredPercent}%)`,
      )
    }
    expect(figures[1]?.coveredPercent).toBe(100)
    expect(figures[2]?.coveredPercent).toBeGreaterThanOrEqual(80)
  })

  it("shows the counts of the JSON in the README block, never a number written by hand", () => {
    const figures = getPercentages(MAP)
    const block = renderBlock(MAP)
    for (const level of [1, 2, 3]) {
      const row = block.split("\n").find((line) => line.startsWith(`| ${level} `)) ?? ""
      const cells = row
        .split("|")
        .slice(1, -1)
        .map((cell) => Number(cell.trim()))
      const of = figures[level]
      expect(cells).toEqual([
        level,
        MAP.rows.filter((each) => each.level === level).length,
        of?.met,
        of?.assisted,
        of?.open,
        of?.host,
        of?.none,
      ])
    }
  })

  it("keeps the generated host list equal to what the JSON renders", () => {
    expect(read("specs/asvs-host.md")).toBe(renderHostList(MAP))
    expect(claimWordsIn(read("specs/asvs-host.md"))).toEqual([])
  })

  it("uses no claim word in the README block or the map file", () => {
    expect(claimWordsIn(renderBlock(MAP))).toEqual([])
    expect(claimWordsIn(read("specs/asvs.md"))).toEqual([])
    const block = getReadmeBlock()
    if (block !== undefined) expect(claimWordsIn(block)).toEqual([])
  })

  it("says in the block that the map is engineering practice and no certification", () => {
    expect(renderBlock(MAP)).toContain("not a certification, audit result or legal claim")
  })

  it("writes a pointer or path holding backticks as one code span that no backtick inside ends", () => {
    const row = MAP.rows.find((item) => item.applicability === "consumer") ?? MAP.rows[0]
    const odd = {
      ...MAP,
      rows: [
        {
          ...row,
          note: undefined,
          applicability: "consumer",
          status: "consumer",
          pointer: "GUIDE.md#Use `a` or `b`",
        },
      ],
    } as AsvsMap
    expect(renderMap(odd)).toMatch(/\| `` GUIDE\.md#Use `a` or `b` `` +\|/)
  })
})

describe("the ASVS guard on a broken map", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "ipc-asvs-guard-"))
  afterAll(() => rmSync(scratch, { recursive: true, force: true }))
  mkdirSync(path.join(scratch, "test"), { recursive: true })
  writeFileSync(
    path.join(scratch, "test", "a.test.ts"),
    'it("does a thing", () => {})\nit.each([1])("runs each", () => {})\n',
  )
  writeFileSync(path.join(scratch, "GUIDE.md"), "# Guide\n\n## Use it\n")
  const base = { id: "v5.0.0-1.1.1", level: 1, chapter: "V1 Encoding", text: "Verify a thing." }
  const getProblems = (row: Record<string, unknown>) =>
    // @ts-expect-error: the map is hand-edited JSON; most rows here break the row type on purpose, for the guard to name
    getRowProblems({ ...base, ...row }, scratch)

  it("names each field a row gets wrong", () => {
    expect(
      getProblems({ id: "1.1.1", level: 4, text: "", applicability: "maybe", status: "done" }),
    ).toEqual([
      "1.1.1: id is not v<version>-<x>.<y>.<z>. Rename it to that form.",
      "1.1.1: applicability maybe is not allowed. Set it to one of the allowed values.",
      "1.1.1: status done is not allowed. Set it to one of the allowed values.",
      "1.1.1: level is not 1, 2 or 3. Set it to 1, 2 or 3.",
      "1.1.1: has no requirement text. Write the requirement text.",
    ])
  })

  it("holds an applies row to its statuses, its evidence and a gap and next step while open", () => {
    expect(getProblems({ applicability: "applies", status: "consumer" })).toEqual([
      "v5.0.0-1.1.1: applies needs status met, partial or planned. Set the status to one of them.",
      "v5.0.0-1.1.1: consumer needs evidence. Add an evidence entry that names a file.",
    ])
    expect(getProblems({ applicability: "applies", status: "planned" })).toEqual([
      "v5.0.0-1.1.1: planned needs a gap and a next step. Write both.",
    ])
    expect(
      getProblems({
        applicability: "applies",
        status: "met",
        evidence: [
          { test: "test/a.test.ts", title: "does a thing" },
          { test: "test/a.test.ts", title: "runs each" },
          { doc: "GUIDE.md", heading: "Use it" },
          { test: "test/a.test.ts", title: "does another thing" },
          { test: "test/none.test.ts", title: "x" },
          { doc: "GUIDE.md", heading: "Missing" },
          { doc: "NONE.md", heading: "x" },
          { other: 1 },
          null,
        ],
      }),
    ).toEqual([
      'v5.0.0-1.1.1: test/a.test.ts holds no test titled "does another thing"',
      "v5.0.0-1.1.1: test file test/none.test.ts does not exist",
      'v5.0.0-1.1.1: GUIDE.md has no heading "Missing"',
      "v5.0.0-1.1.1: document NONE.md does not exist",
      "v5.0.0-1.1.1: an evidence entry names neither a test nor a document",
      "v5.0.0-1.1.1: an evidence entry is not an object",
    ])
  })

  it("holds a consumer row to its status and a pointer at a heading that exists", () => {
    expect(
      getProblems({ applicability: "consumer", status: "consumer", pointer: "GUIDE.md#Use it" }),
    ).toEqual([])
    expect(getProblems({ applicability: "consumer", status: "met", pointer: "NONE.md#x" })).toEqual(
      [
        "v5.0.0-1.1.1: consumer needs status consumer. Set the status to consumer.",
        "v5.0.0-1.1.1: pointer file NONE.md does not exist. Fix the pointer or write the file.",
      ],
    )
    expect(
      getProblems({ applicability: "consumer", status: "consumer", pointer: "GUIDE.md" }),
    ).toEqual([
      "v5.0.0-1.1.1: GUIDE.md has no heading undefined. Add the heading or fix the pointer.",
    ])
    expect(
      getProblems({
        applicability: "consumer",
        status: "consumer",
        evidence: [{ doc: "GUIDE.md", heading: "Gone" }],
      }),
    ).toEqual([
      'v5.0.0-1.1.1: GUIDE.md has no heading "Gone"',
      "v5.0.0-1.1.1: pointer file  does not exist. Fix the pointer or write the file.",
    ])
  })

  it("holds a not applicable row to a reason, a scope and, for a host row, all four answers", () => {
    expect(getProblems({ applicability: "not applicable", status: "met", reason: " " })).toEqual([
      "v5.0.0-1.1.1: not applicable needs status not applicable. Set the status to not applicable.",
      "v5.0.0-1.1.1: not applicable needs a reason. Write a reason as a full sentence.",
      'v5.0.0-1.1.1: not applicable needs a scope of "host" or "none". Set the scope to one of them.',
    ])
    const host = {
      applicability: "not applicable",
      status: "not applicable",
      reason: "The app's.",
      scope: "host",
    }
    expect(getProblems({ ...host, answers: { thing: "a", option: "b", listener: "c" } })).toEqual([
      "v5.0.0-1.1.1: a host row needs the four answers: thing, option, listener, value. Write each answer as a full sentence.",
    ])
    expect(
      getProblems({ ...host, answers: { thing: "a", option: "b", listener: "c", value: "d" } }),
    ).toEqual([])
  })

  it("finds a missing header, a repeated id, a row outside the id lists and a count that does not match", () => {
    const getRow = (id: string, level = 1) => ({ ...base, id, level })
    // @ts-expect-error: the map file is hand-edited JSON; this malformed shape is what mapProblems must report
    expect(mapProblems({ rows: "none" })).toEqual([
      "the map has no standard. Add it to the map header.",
      "the map has no version. Add it to the map header.",
      "the map has no source. Add it to the map header.",
      "the map has no read. Add it to the map header.",
      "the map has no rows. Add the rows array.",
    ])
    const broken = {
      standard: "OWASP ASVS",
      version: "5.0.0",
      source: "s",
      read: "2026-01-01",
      expected: { "1": 3, "2": 0 },
      idsByLevel: { "1": ["v5.0.0-1.1.1", "v5.0.0-1.1.2"], "2": [] },
      rows: [
        getRow("v5.0.0-1.1.1"),
        getRow("v5.0.0-1.1.1"),
        getRow("v5.0.0-1.1.3"),
        { ...getRow("v5.0.0-9.9.9", 3), scope: "host" },
      ],
      seams: ["v5.0.0-9.9.9", "v5.0.0-0.0.0"],
    }
    // @ts-expect-error: the map file is hand-edited JSON; this malformed shape is what mapProblems must report
    expect(mapProblems(broken)).toEqual([
      "v5.0.0-1.1.1: appears more than once. Remove the duplicate row.",
      "v5.0.0-1.1.2: Level 1 row is missing. Add the row.",
      "v5.0.0-1.1.3: is not in the Level 1 id list. Add the id to the list or remove the row.",
      "Level 1 lists 2 ids, expected 3. Fix the list or the expected count.",
      "the map lists no Level 3 ids. Add the idsByLevel list for it.",
      "v5.0.0-9.9.9: is a seam row of this package, so it cannot be a host row",
      "v5.0.0-0.0.0: listed as a seam but is no row of the map",
    ])
    // @ts-expect-error: the map file is hand-edited JSON; this malformed shape is what mapProblems must report
    expect(mapProblems({ ...broken, seams: undefined, expected: {} })).toContain(
      "the map has host rows and lists no seams",
    )
    // @ts-expect-error: the map file is hand-edited JSON; this malformed shape is what mapProblems must report
    expect(mapProblems({ ...broken, seams: undefined, expected: {} })).toContain(
      "the map expects no Level 1 count. Set the expected count.",
    )
  })

  it("keeps the Level 1 line off while a Level 1 row is open or missing, and finds every claim word", () => {
    const open = {
      ...MAP,
      rows: MAP.rows.map((each) =>
        each.id === "v5.0.0-1.2.2" ? { ...each, status: "partial" } : each,
      ),
    }
    expect(getLevel1Failures(open as AsvsMap, ROOT)).toContain(
      "v5.0.0-1.2.2: Level 1 row is partial",
    )
    const missing = { ...MAP, rows: MAP.rows.filter((each) => each.id !== "v5.0.0-1.2.2") }
    expect(getLevel1Failures(missing, ROOT)).toEqual([
      "v5.0.0-1.2.2: Level 1 row is missing. Add the row.",
    ])
    expect(renderBlock(open as AsvsMap, false)).not.toContain(LINE)
    expect(claimWordsIn("It is Certified and guarantees, and is compliant with it.")).toEqual([
      "certified",
      "compliant with",
      "guarantees",
    ])
  })
})
