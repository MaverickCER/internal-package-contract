import { describe, expect, it } from "vitest"
import {
  describeGroup,
  renderTrendTable,
  getTrendOf,
  getTrendRows,
} from "../scripts/benchmark/trend.mjs"

const getEntry = (cls: string | null, notation: string | null, extra: object = {}) => ({
  class: cls,
  notation,
  ...extra,
})

describe("describeGroup", () => {
  it("names the function and variant, and the variable that is varied", () => {
    expect(describeGroup("fn:parse")).toEqual({ name: "parse", variable: "—" })
    expect(describeGroup("fn:parse", "file")).toEqual({ name: "parse", variable: "file" })
    expect(describeGroup("fn:parse@cold", "file")).toEqual({
      name: "parse (cold)",
      variable: "file",
    })
    expect(describeGroup("fn:parse#width")).toEqual({ name: "parse", variable: "width" })
    expect(describeGroup("fn:parse#width", "depth")).toEqual({ name: "parse", variable: "depth" })
  })
  it("shows any other group as it is", () => {
    expect(describeGroup("end-to-end:baseline")).toEqual({
      name: "end-to-end:baseline",
      variable: "—",
    })
    expect(describeGroup("end-to-end:baseline", "item")).toEqual({
      name: "end-to-end:baseline",
      variable: "item",
    })
  })
})

describe("getTrendOf", () => {
  const linear = getEntry("linear", "O(n)")
  const quadratic = getEntry("quadratic", "O(n²)")
  it("says the same, worse or improved, with both notations", () => {
    expect(getTrendOf(linear, linear, true)).toBe("same")
    expect(getTrendOf(quadratic, linear, true)).toBe("worse (O(n) → O(n²))")
    expect(getTrendOf(linear, quadratic, true)).toBe("improved (O(n²) → O(n))")
  })
  it("compares neighbouring classes too", () => {
    expect(getTrendOf(getEntry("linearithmic", "O(n log n)"), linear, true)).toBe(
      "worse (O(n) → O(n log n))",
    )
    expect(
      getTrendOf(getEntry("constant", "O(1)"), getEntry("logarithmic", "O(log n)"), true),
    ).toBe("improved (O(log n) → O(1))")
  })
  it("says N/A, and why, when either run could not determine it", () => {
    expect(getTrendOf(getEntry(null, null), linear, true)).toBe(
      "N/A (this run could not determine it)",
    )
    expect(getTrendOf(undefined, linear, true)).toBe("N/A (this run could not determine it)")
    expect(getTrendOf(linear, getEntry(null, null), true)).toBe(
      "N/A (the previous run could not determine it)",
    )
    expect(getTrendOf(linear, { notation: "O(n)" }, true)).toBe(
      "N/A (the previous run could not determine it)",
    )
    expect(getTrendOf({ notation: "O(n)" }, linear, true)).toBe(
      "N/A (this run could not determine it)",
    )
  })
  it("says N/A when there was nothing to compare with", () => {
    expect(getTrendOf(linear, undefined, false)).toBe("N/A (no previous run)")
    expect(getTrendOf(linear, undefined, true)).toBe("N/A (not measured in the previous run)")
    expect(getTrendOf(getEntry(null, null), undefined, false)).toBe(
      "N/A (this run could not determine it)",
    )
  })
})

describe("getTrendRows and renderTrendTable", () => {
  const run = (complexity: object) => ({ analysis: { complexity } })
  it("gives one row per group, in order, with the variable each varies", () => {
    const rows = getTrendRows(
      run({
        "fn:a": getEntry("linear", "O(n)", { variable: "item" }),
        "fn:a#width": getEntry("constant", "O(1)", { variable: "width" }),
        "fn:b": getEntry(null, null),
      }),
      run({ "fn:a": getEntry("quadratic", "O(n²)"), "fn:b": getEntry("linear", "O(n)") }),
    )
    expect(rows).toEqual([
      { name: "a", variable: "item", bigO: "O(n)", trend: "improved (O(n²) → O(n))" },
      {
        name: "a",
        variable: "width",
        bigO: "O(1)",
        trend: "N/A (not measured in the previous run)",
      },
      {
        name: "b",
        variable: "—",
        bigO: "undetermined",
        trend: "N/A (this run could not determine it)",
      },
    ])
  })
  it("tells a first run, or a previous run without an analysis, from a new group", () => {
    const current = run({ "fn:a": getEntry("linear", "O(n)") })
    for (const previous of [undefined, null, {}, { analysis: {} }]) {
      expect(getTrendRows(current, previous)[0]?.trend).toBe("N/A (no previous run)")
    }
  })
  it("has no rows without an analysis", () => {
    expect(getTrendRows(undefined, undefined)).toEqual([])
    expect(getTrendRows({}, {})).toEqual([])
    expect(getTrendRows({ analysis: {} }, {})).toEqual([])
  })
  it("tolerates a group recorded as nothing", () => {
    expect(getTrendRows(run({ "fn:a": null }), run({}))).toEqual([
      {
        name: "a",
        variable: "—",
        bigO: "undetermined",
        trend: "N/A (this run could not determine it)",
      },
    ])
  })
  it("renders a Markdown table", () => {
    expect(
      renderTrendTable([{ name: "a", variable: "item", bigO: "O(n)", trend: "same" }]),
    ).toEqual([
      "| Function | Variable | Big-O | Since the last run |",
      "|---|---|---|---|",
      "| `a` | item | O(n) | same |",
    ])
    expect(renderTrendTable([])).toHaveLength(2)
  })
})
