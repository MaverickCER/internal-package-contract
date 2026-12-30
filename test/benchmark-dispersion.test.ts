import { describe, expect, it } from "vitest"
import { buildEntry } from "../scripts/benchmark/append-history.mjs"
import { getDispersionOf, getResultsToMeasurements } from "../scripts/benchmark/lib/results.mjs"
import type { DurationLike, RawTierEntry } from "../scripts/benchmark/lib/results.mjs"

const getTier = (durationMs: DurationLike, extra: Partial<RawTierEntry> = {}): RawTierEntry => ({
  status: "completed",
  durationMs,
  ...extra,
})
const getResults = (tiers: Record<string, unknown>, metadata?: unknown) => ({
  ...(metadata === undefined ? {} : { metadata }),
  results: { g: { tiers } },
})

describe("getDispersionOf", () => {
  it("keeps the standard deviation, the 95th percentile and the iteration count when they are finite numbers", () => {
    expect(
      getDispersionOf({ durationMs: { medianMs: 1, stdDevMs: 0.2, p95Ms: 1.5, iterations: 60 } }),
    ).toEqual({ stdDevMs: 0.2, p95Ms: 1.5, iterations: 60 })
  })
  it("keeps only what is present and finite, and nothing for a derived entry with just a median", () => {
    expect(getDispersionOf({ durationMs: { medianMs: 1, stdDevMs: 0 } })).toEqual({ stdDevMs: 0 })
    expect(getDispersionOf({ durationMs: { medianMs: 1 } })).toEqual({})
    expect(
      getDispersionOf({
        durationMs: { medianMs: 1, stdDevMs: "x", p95Ms: Infinity, iterations: NaN },
      }),
    ).toEqual({})
    expect(getDispersionOf(undefined)).toEqual({})
  })
  it("reads the same source as the median: totalMs when an entry has one", () => {
    expect(
      getDispersionOf({
        totalMs: { medianMs: 9, stdDevMs: 3 },
        durationMs: { medianMs: 1, stdDevMs: 0.1 },
      }),
    ).toEqual({ stdDevMs: 3 })
  })
})

describe("getResultsToMeasurements keeps dispersion", () => {
  it("carries it beside the median and inputs", () => {
    expect(
      getResultsToMeasurements({
        results: {
          g: {
            tiers: {
              a: getTier(
                { medianMs: 2, stdDevMs: 0.5, p95Ms: 3, iterations: 10 },
                { inputs: { n: 4 } },
              ),
            },
          },
        },
      }),
    ).toEqual({
      g: { a: { medianMs: 2, inputs: { n: 4 }, stdDevMs: 0.5, p95Ms: 3, iterations: 10 } },
    })
  })
})

describe("buildEntry keeps dispersion and the processor", () => {
  const getEntryFor = (metadata: unknown) =>
    buildEntry(
      getResults(
        {
          a: getTier(
            { medianMs: 2, stdDevMs: 0.5, p95Ms: 3, iterations: 10 },
            { inputs: { n: 4 } },
          ),
        },
        metadata,
      ),
      { commit: "abc" },
    )
  it("records stdDevMs, p95Ms and iterations on each tier", () => {
    expect(
      (getEntryFor({}) as { measurements: Record<string, Record<string, unknown>> }).measurements[
        "g"
      ]?.["a"],
    ).toMatchObject({
      stdDevMs: 0.5,
      p95Ms: 3,
      iterations: 10,
    })
  })
  it("records the CPU model when the run reported one, and omits it otherwise", () => {
    expect(getEntryFor({ environment: { cpuModel: "EPYC 7763" } })).toMatchObject({
      cpuModel: "EPYC 7763",
    })
    expect(getEntryFor({ environment: { cpuModel: null } })).not.toHaveProperty("cpuModel")
    expect(getEntryFor({})).not.toHaveProperty("cpuModel")
  })
})
