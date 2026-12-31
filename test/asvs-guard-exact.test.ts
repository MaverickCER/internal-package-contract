import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  claimWordsIn,
  getAllProblems,
  getCounts,
  getIsAssisted,
  getLevel1Failures,
  getPercentages,
  getRowProblems,
  getSlug,
  mapProblems,
} from "../scripts/asvs/guard.mjs"
import type { AsvsMap, AsvsRow } from "../scripts/asvs/guard.mjs"

// Each rule of the map's guard with the smallest map that breaks it, and the whole message it gives.
let root = ""
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-asvs-guard-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const put = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

const ID = "v5.0.0-1.1.1"
const makeRow = (over: Record<string, unknown> = {}): AsvsRow =>
  ({
    id: ID,
    level: 1,
    chapter: "V1",
    text: "Verify it.",
    applicability: "not applicable",
    status: "not applicable",
    reason: "There is none.",
    scope: "none",
    ...over,
  }) as AsvsRow
const makeMap = (rows: AsvsRow[], over: Record<string, unknown> = {}): AsvsMap => {
  const idsByLevel = Object.fromEntries(
    [1, 2, 3].map((level) => [
      String(level),
      rows.filter((row) => row.level === level).map((row) => row.id),
    ]),
  )
  return {
    standard: "ASVS",
    version: "5.0.0",
    source: "https://x.dev",
    read: "2026-01-01",
    seams: [],
    idsByLevel,
    expected: Object.fromEntries(
      Object.entries(idsByLevel).map(([level, ids]) => [level, ids.length]),
    ),
    rows,
    ...over,
  }
}
const list = (over: Record<string, unknown>) =>
  getRowProblems(makeRow(over), root).map((problem) => problem.replace(`${ID}: `, ""))
const APPLIES = { applicability: "applies", status: "met", reason: undefined, scope: undefined }
const CONSUMER = { ...APPLIES, applicability: "consumer", status: "consumer" }

describe("getSlug", () => {
  it("keeps lower-case letters, digits and hyphens, and joins words with a hyphen", () => {
    expect(getSlug("What's new, in v2-beta?")).toBe("whats-new-in-v2-beta")
  })
})

describe("a row", () => {
  it("passes when it states everything", () => {
    expect(list({})).toEqual([])
  })

  it("needs an id, an applicability, a status, a level and a text of the right form", () => {
    for (const id of [undefined, "1.1.1", `x${ID}`, `${ID}x`, [ID]])
      expect(getRowProblems(makeRow({ id }), root)).toEqual([
        `${String(id)}: id is not v<version>-<x>.<y>.<z>. Rename it to that form.`,
      ])
    expect(list({ applicability: "maybe" })).toEqual([
      "applicability maybe is not allowed. Set it to one of the allowed values.",
    ])
    expect(list({ status: "done" })).toEqual([
      "status done is not allowed. Set it to one of the allowed values.",
      "not applicable needs status not applicable. Set the status to not applicable.",
    ])
    expect(list({ level: 4 })).toEqual(["level is not 1, 2 or 3. Set it to 1, 2 or 3."])
    for (const text of [undefined, 5, ""])
      expect(list({ text })).toEqual(["has no requirement text. Write the requirement text."])
  })

  it("needs a gap and a next step while it is partial or planned", () => {
    put("a.test.ts", 'it("a", f)')
    const evidence = [{ test: "a.test.ts", title: "a" }]
    for (const status of ["partial", "planned"]) {
      const needed = [`${status} needs a gap and a next step. Write both.`]
      expect(list({ ...APPLIES, evidence, status })).toEqual(needed)
      expect(list({ ...APPLIES, evidence, status, gap: "g" })).toEqual(needed)
      expect(list({ ...APPLIES, evidence, status, next: "n" })).toEqual(needed)
      expect(list({ ...APPLIES, evidence, status, gap: "g", next: "n" })).toEqual([])
    }
    expect(list({ ...APPLIES, evidence })).toEqual([])
  })

  it("needs a reason and a scope when it does not apply, and four answers from a host", () => {
    expect(list({ reason: " " })).toEqual([
      "not applicable needs a reason. Write a reason as a full sentence.",
    ])
    expect(list({ scope: "all" })).toEqual([
      'not applicable needs a scope of "host" or "none". Set the scope to one of them.',
    ])
    const answers = { thing: "a", option: "b", listener: "c", value: "d" }
    const needed = [
      "a host row needs the four answers: thing, option, listener, value. Write each answer as a full sentence.",
    ]
    expect(list({ scope: "host" })).toEqual(needed)
    expect(list({ scope: "host", answers: { ...answers, value: "" } })).toEqual(needed)
    expect(list({ scope: "host", answers })).toEqual([])
  })
})

describe("the evidence of a row", () => {
  const listFor = (entry: unknown) => list({ ...APPLIES, evidence: [entry] })

  it("is an object that names a test or a document", () => {
    for (const entry of [null, "a.test.ts", 1])
      expect(listFor(entry)).toEqual(["an evidence entry is not an object"])
    for (const entry of [{}, { test: 1 }, { doc: 1 }])
      expect(listFor(entry)).toEqual(["an evidence entry names neither a test nor a document"])
    expect(listFor({ test: "a.test.ts", title: "a" })).toEqual([
      "test file a.test.ts does not exist",
    ])
    expect(listFor({ doc: "a.md", heading: "a" })).toEqual(["document a.md does not exist"])
  })

  it("finds a title in any quotes, after it, test or a table, whatever the space before it", () => {
    for (const source of [
      'it("a b", f)',
      "test('a b', f)",
      "  it(\n    `a b`, f)",
      'it.each([1])("a b", f)',
      'const x = "a b"\nit("a b", f)',
    ]) {
      put("a.test.ts", source)
      expect(listFor({ test: "a.test.ts", title: "a b" }), source).toEqual([])
    }
  })

  it("does not take the title's words anywhere else for a test", () => {
    for (const source of [
      'describe("a b", f)',
      'edit("a b", f)',
      'it.skip("a b", f)',
      'it("a b c", f)',
      "it(a b, f)",
      'const it = "a b"',
      'f("a b")\nit(',
      'it(x, "a b")',
      '"a b"',
    ]) {
      put("a.test.ts", source)
      expect(listFor({ test: "a.test.ts", title: "a b" }), source).toEqual([
        'a.test.ts holds no test titled "a b"',
      ])
    }
    put("a.test.ts", 'it("undefined", f)')
    expect(listFor({ test: "a.test.ts" })).toEqual(["a.test.ts holds no test titled undefined"])
  })

  it("finds a heading of any level by its slug, and only a heading", () => {
    put(
      "a.md",
      "# One two\n###  Three!  \n#four\n five\ntext # six\n # seven\n#eight nine\n# undefined\n",
    )
    for (const heading of ["One two", "one-two", "Three", "undefined"])
      expect(listFor({ doc: "a.md", heading }), heading).toEqual([])
    for (const heading of ["four", "five", "six", "text  six", "seven", "eight nine", "One"])
      expect(listFor({ doc: "a.md", heading }), heading).toEqual([
        `a.md has no heading ${JSON.stringify(heading)}`,
      ])
    expect(listFor({ doc: "a.md" })).toEqual(["a.md has no heading undefined"])
  })
})

describe("a row that applies", () => {
  it("is met, partial or planned, with evidence unless it is planned", () => {
    expect(list({ ...APPLIES, status: "consumer" })).toEqual([
      "applies needs status met, partial or planned. Set the status to one of them.",
      "consumer needs evidence. Add an evidence entry that names a file.",
    ])
    for (const evidence of [undefined, [], "a"])
      expect(list({ ...APPLIES, evidence })).toEqual([
        "met needs evidence. Add an evidence entry that names a file.",
      ])
    expect(list({ ...APPLIES, status: "planned", gap: "g", next: "n" })).toEqual([])
  })
})

describe("a consumer row", () => {
  it("points at a heading that exists", () => {
    put("README.md", "# Your part\n")
    expect(list({ ...CONSUMER, pointer: "README.md#your-part" })).toEqual([])
    expect(list({ ...CONSUMER, status: "met", pointer: "README.md#your-part" })).toEqual([
      "consumer needs status consumer. Set the status to consumer.",
    ])
    expect(list({ ...CONSUMER, pointer: "README.md#your-part", evidence: [1] })).toEqual([
      "an evidence entry is not an object",
    ])
    expect(list({ ...CONSUMER, pointer: "README.md" })).toEqual([
      "README.md has no heading undefined. Add the heading or fix the pointer.",
    ])
    expect(list({ ...CONSUMER, pointer: "README.md#mine" })).toEqual([
      'README.md has no heading "mine". Add the heading or fix the pointer.',
    ])
    expect(list({ ...CONSUMER, pointer: "GONE.md#a" })).toEqual([
      "pointer file GONE.md does not exist. Fix the pointer or write the file.",
    ])
    expect(list(CONSUMER)).toEqual([
      "pointer file  does not exist. Fix the pointer or write the file.",
    ])
  })

  it("is assisted with a named test and a line in the README, the guide or docs", () => {
    const row = {
      ...CONSUMER,
      evidence: [
        { doc: "a.md", heading: "a" },
        { test: "a", title: "a" },
      ],
      pointer: "docs/a/b.md#c",
    }
    for (const pointer of ["docs/a/b.md#c", "README.md#c", "GUIDE.md#c"])
      expect(getIsAssisted(makeRow({ ...row, pointer })), pointer).toBe(true)
    for (const pointer of [
      undefined,
      "docs/#c",
      "docs/a.md",
      "docs/a.md#",
      "x/README.md#c",
      "READMExmd#c",
      "SECURITY.md#c",
    ])
      expect(getIsAssisted(makeRow({ ...row, pointer })), pointer).toBe(false)
    expect(getIsAssisted(makeRow({ ...row, applicability: "applies" }))).toBe(false)
    expect(getIsAssisted(makeRow({ ...row, evidence: undefined }))).toBe(false)
    expect(getIsAssisted(makeRow({ ...row, evidence: row.evidence.slice(0, 1) }))).toBe(false)
  })
})

describe("the map", () => {
  const FIRST = makeRow()
  const SECOND = makeRow({ id: "v5.0.0-1.1.2", level: 2 })

  it("passes when the lists, the counts and the rows agree, with no seam list needed without host rows", () => {
    expect(mapProblems(makeMap([FIRST, SECOND]))).toEqual([])
    expect(mapProblems(makeMap([FIRST, SECOND], { seams: undefined }))).toEqual([])
  })

  it("names each header field that is missing or empty, and a map without rows", () => {
    expect(
      mapProblems(makeMap([], { standard: undefined, version: "", source: 1, read: "" })),
    ).toEqual(
      ["standard", "version", "source", "read"].map(
        (key) => `the map has no ${key}. Add it to the map header.`,
      ),
    )
    expect(mapProblems(makeMap([], { read: "", rows: undefined }))).toEqual([
      "the map has no read. Add it to the map header.",
      "the map has no rows. Add the rows array.",
    ])
  })

  it("compares the rows with the ids and the counts it keeps", () => {
    expect(mapProblems(makeMap([FIRST, FIRST]))).toEqual([
      `${ID}: appears more than once. Remove the duplicate row.`,
    ])
    expect(
      mapProblems(
        makeMap([FIRST], {
          idsByLevel: { 1: ["v5.0.0-9.9.9"], 2: [] },
          expected: { 1: 2 },
        }),
      ),
    ).toEqual([
      "v5.0.0-9.9.9: Level 1 row is missing. Add the row.",
      `${ID}: is not in the Level 1 id list. Add the id to the list or remove the row.`,
      "Level 1 lists 1 ids, expected 2. Fix the list or the expected count.",
      "the map expects no Level 2 count. Set the expected count.",
      "the map lists no Level 3 ids. Add the idsByLevel list for it.",
    ])
    expect(mapProblems(makeMap([FIRST], { idsByLevel: undefined }))).toEqual(
      [1, 2, 3].map(
        (level) => `the map lists no Level ${String(level)} ids. Add the idsByLevel list for it.`,
      ),
    )
    expect(mapProblems(makeMap([FIRST], { expected: undefined }))).toEqual(
      [1, 2, 3].map(
        (level) => `the map expects no Level ${String(level)} count. Set the expected count.`,
      ),
    )
  })

  it("keeps a seam and a host row apart", () => {
    const host = makeRow({ scope: "host" })
    expect(mapProblems(makeMap([host], { seams: undefined }))).toEqual([
      "the map has host rows and lists no seams",
    ])
    expect(mapProblems(makeMap([host, SECOND], { seams: [ID, SECOND.id, "v1"] }))).toEqual([
      `${ID}: is a seam row of this package, so it cannot be a host row`,
      "v1: listed as a seam but is no row of the map",
    ])
  })

  it("joins its own problems and every row's", () => {
    const map = makeMap([makeRow({ text: "" }), makeRow({ ...SECOND, text: "" })], { read: "" })
    expect(getAllProblems(map, root)).toEqual([
      "the map has no read. Add it to the map header.",
      `${ID}: has no requirement text. Write the requirement text.`,
      `${SECOND.id}: has no requirement text. Write the requirement text.`,
    ])
  })
})

describe("the Level 1 line", () => {
  it("is stopped by a missing row, a row with a problem, an open row and an unassisted consumer row", () => {
    put("README.md", "# Yours\n")
    put("a.test.ts", 'it("a", f)')
    const evidence = [{ test: "a.test.ts", title: "a" }]
    const pointer = "README.md#yours"
    const makeId = (last: number) => `v5.0.0-1.1.${String(last)}`
    const rows = [
      makeRow({ ...APPLIES, id: makeId(1), evidence }),
      makeRow({ ...APPLIES, id: makeId(2), status: "planned", gap: "g", next: "n" }),
      makeRow({ ...CONSUMER, id: makeId(3), pointer }),
      makeRow({ ...CONSUMER, id: makeId(4), pointer, evidence }),
      makeRow({ id: makeId(5), text: "" }),
      makeRow({ ...APPLIES, id: makeId(6), level: 2, status: "planned" }),
    ]
    const idsByLevel = {
      1: [...rows.slice(0, 5).map((row) => row.id), makeId(9)],
      2: [],
      3: [makeId(8)],
    }
    expect(getLevel1Failures(makeMap(rows, { idsByLevel }), root)).toEqual([
      `${makeId(9)}: Level 1 row is missing. Add the row.`,
      `${makeId(5)}: has no requirement text. Write the requirement text.`,
      `${makeId(2)}: Level 1 row is planned`,
      `${makeId(3)}: Level 1 consumer row needs a named test and a README, guide or docs line`,
    ])
  })
})

describe("the figures", () => {
  const evidence = [{ test: "a.test.ts", title: "a" }]
  const MAP = makeMap([
    makeRow({ ...APPLIES }),
    makeRow({ ...APPLIES, status: "partial" }),
    makeRow({ ...CONSUMER, evidence, pointer: "README.md#a" }),
    makeRow({ ...CONSUMER }),
    makeRow({ ...CONSUMER, status: "met" }),
    makeRow({ ...APPLIES, status: "planned" }),
    makeRow({ scope: "host" }),
    makeRow({ scope: "host" }),
    makeRow({}),
    makeRow({ ...APPLIES, level: 2 }),
  ])
  const NONE = { met: 0, partial: 0, planned: 0, consumer: 0, "not applicable": 0 }

  it("counts each level's rows by status, and how many that apply are met", () => {
    expect({ ...getCounts(MAP) }).toEqual({
      1: {
        total: 9,
        byStatus: { met: 2, partial: 1, planned: 1, consumer: 2, "not applicable": 3 },
        applies: 3,
        appliesMet: 1,
      },
      2: { total: 1, byStatus: { ...NONE, met: 1 }, applies: 1, appliesMet: 1 },
      3: { total: 0, byStatus: NONE, applies: 0, appliesMet: 0 },
    })
  })

  it("covers what is met or assisted, and cuts the share to one decimal", () => {
    expect({ ...getPercentages(MAP) }).toEqual({
      1: {
        applicable: 6,
        met: 2,
        assisted: 1,
        open: 3,
        host: 2,
        none: 1,
        covered: 3,
        coveredPercent: 50,
      },
      2: {
        applicable: 1,
        met: 1,
        assisted: 0,
        open: 0,
        host: 0,
        none: 0,
        covered: 1,
        coveredPercent: 100,
      },
      3: {
        applicable: 0,
        met: 0,
        assisted: 0,
        open: 0,
        host: 0,
        none: 0,
        covered: 0,
        coveredPercent: 0,
      },
    })
    const thirds = makeMap([
      makeRow({ ...APPLIES }),
      makeRow({ ...APPLIES }),
      makeRow({ ...APPLIES, status: "partial" }),
    ])
    expect(getPercentages(thirds)[1]?.coveredPercent).toBe(66.6)
  })
})

describe("claimWordsIn", () => {
  it("finds each claim whatever its case, in the list's order", () => {
    expect(claimWordsIn("It Guarantees and is CERTIFIED.")).toEqual(["certified", "guarantees"])
    expect(claimWordsIn("compliant with X, verified by a third party")).toEqual([
      "compliant with",
      "verified by a third party",
    ])
    expect(claimWordsIn("It checks.")).toEqual([])
  })
})
