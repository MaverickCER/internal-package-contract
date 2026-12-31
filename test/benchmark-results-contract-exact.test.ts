import { describe, expect, it } from "vitest"
import { RESULTS_SCHEMA_VERSION, validateResults } from "../scripts/benchmark/kit/index.mjs"

const getStats = (extra: Record<string, unknown> = {}) => ({
  minMs: 1,
  medianMs: 2,
  p95Ms: 3,
  maxMs: 4,
  stdDevMs: 0.5,
  iterations: 5,
  warmupIterations: 2,
  ...extra,
})
const getCompleted = (extra: Record<string, unknown> = {}) => ({
  id: "fn:sum",
  status: "completed",
  inputs: { items: 20 },
  durationMs: getStats(),
  cpuMs: getStats(),
  heapDeltaBytes: 10,
  ...extra,
})
type Loose = Record<string, unknown>

/** A valid results object, as plain data; each test breaks one piece. */
function getResults(overrides: { metadata?: Loose; groups?: Loose; analysis?: Loose } = {}): Loose {
  return {
    metadata: {
      schemaVersion: RESULTS_SCHEMA_VERSION,
      package: { name: "demo" },
      workload: { unit: "item" },
      tiers: [20],
      environment: {},
      git: {},
      bundleSizes: {},
      costRates: {},
      timing: {},
      ...overrides.metadata,
    },
    results: overrides.groups ?? { "fn:sum": { area: "function", tiers: { n20: getCompleted() } } },
    analysis: { complexity: {}, endToEnd: [], contribution: [], cost: {}, ...overrides.analysis },
  }
}
const group = (tiers: Loose, area: unknown = "function") => ({ "fn:sum": { area, tiers } })
const AT = 'results["fn:sum"].tiers.n20'

describe("validateResults() on the whole file", () => {
  it("accepts a valid file, and nothing that is not an object", () => {
    expect(validateResults(getResults())).toEqual([])
    for (const value of [null, undefined, 3, "x", [], [getResults()]]) {
      expect(validateResults(value), String(value)).toEqual([
        "results must be an object. Add the object.",
      ])
    }
  })

  it("reports each missing top-level section", () => {
    expect(validateResults({})).toEqual([
      "metadata must be an object. Add the object.",
      "results must map each group to its tiers. Add the groups map.",
      "analysis must be an object. Add the object.",
    ])
    for (const value of [null, [], "x", 1]) {
      expect(validateResults({ metadata: value, results: value, analysis: value })).toEqual([
        "metadata must be an object. Add the object.",
        "results must map each group to its tiers. Add the groups map.",
        "analysis must be an object. Add the object.",
      ])
    }
  })
})

describe("metadata", () => {
  const getMetadataProblems = (metadata: Loose) => validateResults(getResults({ metadata }))

  it("needs the current schema version", () => {
    expect(getMetadataProblems({ schemaVersion: RESULTS_SCHEMA_VERSION - 1 })).toEqual([
      `metadata.schemaVersion must be ${String(RESULTS_SCHEMA_VERSION)}. Set it to that version.`,
    ])
    expect(getMetadataProblems({ schemaVersion: undefined })).toHaveLength(1)
  })

  it("needs a package name and a workload unit that are strings", () => {
    for (const bad of [undefined, null, 3, {}]) {
      expect(getMetadataProblems({ package: { name: bad } }), String(bad)).toEqual([
        "metadata.package.name must be a string. Set it to a string.",
      ])
      expect(getMetadataProblems({ workload: { unit: bad } }), String(bad)).toEqual([
        "metadata.workload.unit must be a string. Set it to a string.",
      ])
    }
    expect(getMetadataProblems({ package: undefined })).toEqual([
      "metadata.package.name must be a string. Set it to a string.",
    ])
    expect(getMetadataProblems({ workload: null })).toEqual([
      "metadata.workload.unit must be a string. Set it to a string.",
    ])
    expect(getMetadataProblems({ package: { name: "" }, workload: { unit: "" } })).toEqual([])
  })

  it("needs a non-empty list of tiers", () => {
    const message = "metadata.tiers must list the measured sizes. Add the sizes."
    for (const bad of [undefined, [], "20", { length: 1 }])
      expect(getMetadataProblems({ tiers: bad }), String(bad)).toEqual([message])
    expect(getMetadataProblems({ tiers: [1] })).toEqual([])
  })

  it("needs each descriptive section to be an object", () => {
    for (const key of ["environment", "git", "bundleSizes", "costRates", "timing"]) {
      for (const bad of [undefined, null, [], "x", 1]) {
        expect(getMetadataProblems({ [key]: bad }), `${key} ${String(bad)}`).toEqual([
          `metadata.${key} must be an object. Add the object.`,
        ])
      }
    }
  })
})

describe("groups", () => {
  const groupProblems = (groups: Loose) => validateResults(getResults({ groups }))

  it("needs an area of end-to-end or function, and tiers that are an object", () => {
    const area =
      'results["fn:sum"].area must be "end-to-end" or "function". Set the area to one of them.'
    for (const bad of ["other", "", undefined, 3])
      expect(
        groupProblems({ "fn:sum": { area: bad, tiers: { n20: getCompleted() } } }),
        String(bad),
      ).toEqual([area])
    expect(groupProblems(group({ n20: getCompleted() }, "end-to-end"))).toEqual([])
    const tiers = 'results["fn:sum"].tiers must be an object. Add the object.'
    for (const bad of [undefined, null, [], 3, "x"])
      // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
      expect(groupProblems(group(bad)), String(bad)).toEqual([tiers])
    expect(groupProblems({ "fn:sum": null })).toEqual([area, tiers])
    expect(groupProblems({ "fn:sum": undefined })).toEqual([area, tiers])
  })

  it("names every group it reports", () => {
    expect(groupProblems({ a: { area: "x", tiers: {} }, b: { area: "y", tiers: {} } })).toEqual([
      'results["a"].area must be "end-to-end" or "function". Set the area to one of them.',
      'results["b"].area must be "end-to-end" or "function". Set the area to one of them.',
    ])
  })
})

describe("tiers", () => {
  const getTierProblems = (tiers: Loose) => validateResults(getResults({ groups: group(tiers) }))

  it("are named n followed by digits, nothing more", () => {
    for (const ok of ["n1", "n640", "n0"])
      expect(getTierProblems({ [ok]: getCompleted() }), ok).toEqual([])
    for (const bad of ["xn640", "n640x", "640", "n", "n6.4", "N640", "n-1", " n640", "n640 "]) {
      expect(getTierProblems({ [bad]: getCompleted() }), bad).toEqual([
        `results["fn:sum"].tiers.${bad}: tier names look like "n640". Rename the tier.`,
      ])
    }
  })

  it("need an id string and an inputs object, and survive a null entry", () => {
    expect(getTierProblems({ n20: getCompleted({ id: 5 }) })).toEqual([
      `${AT}.id must be a string. Set it to a string.`,
    ])
    expect(getTierProblems({ n20: getCompleted({ id: undefined }) })).toEqual([
      `${AT}.id must be a string. Set it to a string.`,
    ])
    for (const bad of [undefined, null, [], "x"])
      expect(getTierProblems({ n20: getCompleted({ inputs: bad }) }), String(bad)).toEqual([
        `${AT}.inputs must be an object. Add the object.`,
      ])
    expect(getTierProblems({ n20: null })).toEqual([
      `${AT}.id must be a string. Set it to a string.`,
      `${AT}.inputs must be an object. Add the object.`,
      `${AT}.status must be "completed" or "failed". Set the status to one of them.`,
    ])
    expect(getTierProblems({ n20: undefined })).toHaveLength(3)
  })

  it("need a status of completed or failed", () => {
    for (const status of ["weird", "", undefined, null, 1]) {
      expect(getTierProblems({ n20: getCompleted({ status }) }), String(status)).toEqual([
        `${AT}.status must be "completed" or "failed". Set the status to one of them.`,
      ])
    }
  })
})

describe("a completed tier", () => {
  const getCompletedProblems = (extra: Loose) =>
    validateResults(getResults({ groups: group({ n20: getCompleted(extra) }) }))
  const keys = ["minMs", "medianMs", "p95Ms", "maxMs", "stdDevMs", "iterations", "warmupIterations"]

  it("needs finite numbers for every duration and CPU statistic", () => {
    for (const key of keys) {
      for (const bad of [
        "1",
        undefined,
        null,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        expect(
          getCompletedProblems({ durationMs: getStats({ [key]: bad }) }),
          `${key} ${String(bad)}`,
        ).toEqual([`${AT}.durationMs.${key} must be a finite number. Write the number.`])
        expect(getCompletedProblems({ cpuMs: getStats({ [key]: bad }) })).toEqual([
          `${AT}.cpuMs.${key} must be a finite number. Write the number.`,
        ])
      }
    }
    expect(getCompletedProblems({ durationMs: getStats({ minMs: 0, medianMs: -1 }) })).toEqual([])
  })

  it("needs the statistics to be objects", () => {
    for (const bad of [undefined, null, [], "x", 3]) {
      expect(getCompletedProblems({ durationMs: bad }), String(bad)).toEqual([
        `${AT}.durationMs must be a duration-statistics object. Write the statistics object.`,
      ])
      expect(getCompletedProblems({ cpuMs: bad })).toEqual([
        `${AT}.cpuMs must be a duration-statistics object. Write the statistics object.`,
      ])
    }
  })

  it("needs a numeric heap delta", () => {
    for (const bad of ["1", undefined, null])
      expect(getCompletedProblems({ heapDeltaBytes: bad }), String(bad)).toEqual([
        `${AT}.heapDeltaBytes must be a number. Write the number.`,
      ])
    expect(getCompletedProblems({ heapDeltaBytes: -5 })).toEqual([])
  })

  it("is held to a lighter shape when it is derived, needing only a median", () => {
    const derived = { derived: true, cpuMs: undefined, heapDeltaBytes: undefined }
    expect(getCompletedProblems({ ...derived, durationMs: { medianMs: 5 } })).toEqual([])
    for (const bad of [undefined, null, {}, { medianMs: "5" }]) {
      expect(getCompletedProblems({ ...derived, durationMs: bad }), String(bad)).toEqual([
        `${AT}.durationMs.medianMs must be a number. Write the number.`,
      ])
    }
    expect(getCompletedProblems({ derived: false, durationMs: { medianMs: 5 } })).not.toEqual([])
    expect(getCompletedProblems({ derived: 0, cpuMs: undefined })).toContain(
      `${AT}.cpuMs must be a duration-statistics object. Write the statistics object.`,
    )
  })
})

describe("a failed tier", () => {
  const getFailedProblems = (extra: Loose) =>
    validateResults(
      getResults({
        groups: group({ n20: { id: "fn:sum", status: "failed", inputs: {}, ...extra } }),
      }),
    )

  it("needs the error's message", () => {
    expect(getFailedProblems({ error: { message: "boom" } })).toEqual([])
    for (const error of [undefined, null, {}, { message: 3 }, "boom"]) {
      expect(getFailedProblems({ error }), String(error)).toEqual([
        `${AT}.error.message must be a string. Set it to a string.`,
      ])
    }
  })
})

describe("analysis", () => {
  const getAnalysisProblems = (analysis: Loose) => validateResults(getResults({ analysis }))

  it("needs complexity and cost as objects, and endToEnd and contribution as arrays", () => {
    const wanted: [string, string, unknown[]][] = [
      ["complexity", "an object", [undefined, null, [], "x"]],
      ["cost", "an object", [undefined, null, [], "x"]],
      ["endToEnd", "an array", [undefined, null, {}, "x"]],
      ["contribution", "an array", [undefined, null, {}, "x"]],
    ]
    for (const [key, kind, bads] of wanted) {
      for (const bad of bads)
        expect(getAnalysisProblems({ [key]: bad }), `${key} ${String(bad)}`).toEqual([
          `analysis.${key} must be ${kind}. Add the ${kind.split(" ")[1] ?? ""}.`,
        ])
    }
  })
})
