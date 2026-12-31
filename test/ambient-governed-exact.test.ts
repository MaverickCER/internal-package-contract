// governed.mjs, one rule at a time: each case breaks one thing in an entry that is otherwise right, and pins the whole answer.
import { describe, expect, it } from "vitest"
import {
  MIN_REASON,
  getEntrySpans,
  getMarkerSpans,
  getReasonProblem,
  normalizeGoverned,
} from "../scripts/ambient/governed.mjs"

const GOOD = {
  file: "dist/run.js",
  marker: "runner",
  capability: "env",
  target: "the spawned child",
  reason: "The script is a string handed to the spawned child, which reads it.",
}
const AT = "ambientCapabilities.governedText[0]"
const getProblems = (over: object): string[] =>
  normalizeGoverned([{ ...GOOD, ...over }], ["env", "fs"]).problems

describe("normalizeGoverned(), exactly", () => {
  it.each([[null], [[]], ["text"]])("refuses the entry %j", (entry) => {
    expect(normalizeGoverned([entry], ["env"])).toEqual({
      entries: [],
      problems: [
        `"${AT}" must be an object. Write it as { file, lines or marker, capability, target, reason }.`,
      ],
    })
  })

  it("names an unknown key and every key there is", () => {
    expect(getProblems({ extra: 1 })).toEqual([
      `"${AT}.extra" is not one of file, lines, marker, capability, target, reason.`,
    ])
  })

  it.each([[5], [""], ["  "]])("refuses the file %j", (file) => {
    expect(getProblems({ file })).toEqual([
      `"${AT}.file" must name a file as the tarball lists it ("dist/run.js").`,
    ])
  })

  it.each([[5], ["ab"], ["ab  "]])("refuses the target %j", (target) => {
    expect(getProblems({ target })).toEqual([
      `"${AT}.target" must name the process that runs the text ("the node -e child started by runChild").`,
    ])
  })

  it.each([[5], ["a b"], [""]])("refuses the marker %j", (marker) => {
    expect(getProblems({ marker })).toEqual([
      `"${AT}.marker" must be a name of letters, digits, "_", "-" and ".".`,
    ])
  })

  it.each([[5], ["12"], [[1]], [[1, 2, 3]], [[0, 2]], [[1, 1.5]], [[3, 2]]])(
    "refuses the lines %j",
    (lines) => {
      expect(getProblems({ marker: undefined, lines })).toEqual([
        `"${AT}.lines" must be [first, last], two line numbers from 1 with first <= last.`,
      ])
    },
  )

  it("accepts the shortest target, one line and the first line", () => {
    expect(getProblems({ target: "abc" })).toEqual([])
    expect(getProblems({ marker: undefined, lines: [1, 1] })).toEqual([])
  })
})

describe("getReasonProblem(), at the limit", () => {
  it("counts the characters that are left once trimmed", () => {
    expect(getReasonProblem("x".repeat(MIN_REASON))).toBeUndefined()
    const problem = `"reason" must be a sentence of at least ${String(MIN_REASON)} characters saying why this text is not the package's own read.`
    expect(getReasonProblem("x".repeat(MIN_REASON - 1))).toBe(problem)
    expect(getReasonProblem(`${"x".repeat(MIN_REASON - 1)}   `)).toBe(problem)
    expect(getReasonProblem(5)).toBe(problem)
  })
})

describe("spans, exactly", () => {
  it.each(["a2", "a_", "a.b", "a-b"])("does not read %s as the marker a", (name) => {
    const text = `// ipc-governed:begin ${name}\nx\n// ipc-governed:end ${name}`
    expect(getMarkerSpans(text, "a")).toEqual({
      spans: [],
      problem: 'neither "ipc-governed:begin a" nor "ipc-governed:end a" is in the file.',
    })
  })

  it("reads a marker that ends its line, or is followed by a space", () => {
    expect(getMarkerSpans("/* ipc-governed:begin a */\nx\n// ipc-governed:end a", "a")).toEqual({
      spans: [[2, 2]],
    })
  })

  it("names the line of the begin comment that is open", () => {
    const begin = "// ipc-governed:begin a"
    expect(getMarkerSpans(`x\ny\n${begin}\nz\n${begin}`, "a")).toEqual({
      spans: [],
      problem: '"ipc-governed:begin a" at line 5 opens inside the span begun at line 3.',
    })
    expect(getMarkerSpans(`x\ny\n${begin}\nz`, "a")).toEqual({
      spans: [],
      problem: '"ipc-governed:begin a" at line 3 has no "ipc-governed:end a" after it.',
    })
  })

  it("covers no line of a range past the end of the file", () => {
    // The span is all that is read of an entry here.
    const { file, capability, target, reason } = GOOD
    const byLines = { file, capability, target, reason }
    expect(getEntrySpans({ ...byLines, lines: [1, 3] }, "a\nb")).toEqual({
      spans: [],
      problem: "lines 1-3 reach past the end of the file, which has 2 lines.",
    })
  })
})
