// The benchmark kit's failure paths: a sample's teardown runs when its operation throws, a rate left undefined
// keeps its default, and a negative amount formats with a leading minus.
import { describe, expect, it } from "vitest"

import { estimateCost, formatUsd, sample, samplePaired } from "../scripts/benchmark/kit/index.mjs"

/** A clock that advances 1 ms per read, with no CPU or heap readings, so sampling ends at once. */
function getInstruments() {
  let now = 0
  return {
    getNow: () => (now += 1),
    getCpuUsage: () => ({ user: 0, system: 0 }),
    getHeapUsed: () => 0,
    collectGarbage: undefined,
  }
}
const QUICK = { warmupIterations: 0, minIterations: 1 }

describe("sample", () => {
  it("runs release when the operation throws, then rejects with the operation's error", async () => {
    let released = 0
    const run = sample(
      () => {
        throw new Error("boom")
      },
      { ...QUICK, instruments: getInstruments(), release: () => void released++ },
    )
    await expect(run).rejects.toThrow("boom")
    expect(released).toBe(1)
  })

  it("rejects with an AggregateError holding both errors when release throws too", async () => {
    const run = sample(
      () => {
        throw new Error("boom")
      },
      {
        ...QUICK,
        instruments: getInstruments(),
        release: () => {
          throw new Error("release failed")
        },
      },
    )
    const error = await run.then(
      () => undefined,
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors.map((each: Error) => each.message)).toEqual([
      "boom",
      "release failed",
    ])
    expect((error as AggregateError).message).toBe(
      "The benchmark operation threw, and so did its release. Fix the operation first, then the release.",
    )
    expect((error as AggregateError).cause).toEqual(new Error("release failed"))
  })
})

describe("samplePaired", () => {
  it("runs a side's release when its run throws, then rejects with the run's error", async () => {
    let released = 0
    const run = samplePaired(
      {
        a: {
          run: () => {
            throw new Error("side a")
          },
          release: () => void released++,
        },
        b: { run: () => 1 },
      },
      { ...QUICK, instruments: getInstruments() },
    )
    await expect(run).rejects.toThrow("side a")
    expect(released).toBe(1)
  })
})

describe("estimateCost and formatUsd", () => {
  it("keeps the default for a rate passed as undefined", () => {
    const operation = { cpuMs: 1, wallMs: 1 }
    // @ts-expect-error: exactOptionalPropertyTypes forbids an explicit undefined, which a JavaScript caller can still pass
    expect(estimateCost(operation, { vCpuHourUsd: undefined })).toEqual(estimateCost(operation))
    // @ts-expect-error: exactOptionalPropertyTypes forbids an explicit undefined, which a JavaScript caller can still pass
    expect(Number.isNaN(estimateCost(operation, { vCpuHourUsd: undefined }).lowUsdPerMillion)).toBe(
      false,
    )
  })

  it("formats a negative amount as its size with a leading minus", () => {
    expect(formatUsd(-2)).toBe("-$2.00")
    expect(formatUsd(-0.5)).toBe("-$0.500")
    expect(formatUsd(-0.0004)).toBe("-$0.0004")
  })
})
