import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import {
  DEFAULT_RATES,
  QUICK_TIERS,
  judgeAgreement,
  analyze,
  computePairedStats,
  estimateCost,
  runSuite,
  measureTimed,
} from "../scripts/benchmark/kit/index.mjs"
import { getGeneratedBy } from "../scripts/benchmark/kit/run.mjs"

type Loose = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- fixtures are deliberately loose

const ROOTS: string[] = []
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true })
})

/** Instruments whose clock advances `step` ms per reading, so every sample takes exactly `step`. */
function getInstruments(step: number, heapDeltas: number[] = [512]) {
  let time = 0
  let heapReads = 0
  let readings = 0
  return {
    getNow: () => {
      readings += 1
      if (readings > 2_000_000) throw new Error("runaway sampler")
      return (time += step)
    },
    getCpuUsage: (previous?: { user: number; system: number }) =>
      previous === undefined ? { user: 0, system: 0 } : { user: 3000, system: 1000 },
    getHeapUsed: () => {
      const read = heapReads++
      return read % 2 === 0 ? 0 : (heapDeltas[Math.floor(read / 2) % heapDeltas.length] ?? 0)
    },
    collectGarbage: undefined,
  }
}

const getSampling = (step = 10, extra: Loose = {}) => ({
  warmupIterations: 0,
  minIterations: 1,
  maxIterations: 1,
  minSampleMs: 0,
  targetDurationMs: 0,
  instruments: getInstruments(step),
  ...extra,
})

function getSuiteOf(overrides: Loose = {}): Loose {
  return {
    package: { name: "demo", version: "1.2.3" },
    workload: { unit: "item", description: "One item.", typicalN: 20 },
    tiers: [20, 40],
    endToEnd: {
      purpose: "x",
      baseline: { run: () => 1 },
      withPackage: { run: () => 2 },
    },
    functions: [{ id: "sum", run: () => 3 }],
    ...overrides,
  }
}

describe("getGeneratedBy()", () => {
  it("names the workflow and run in CI, else the local command", () => {
    expect(getGeneratedBy({})).toBe("npm run benchmark")
    expect(getGeneratedBy({ CI: "" })).toBe("npm run benchmark")
    expect(getGeneratedBy({ CI: "1", GITHUB_WORKFLOW: "CI", GITHUB_RUN_ID: "9" })).toBe(
      "ci: CI (run 9)",
    )
    expect(getGeneratedBy({ CI: "1", GITHUB_WORKFLOW: "CI" })).toBe("ci")
    expect(getGeneratedBy({ CI: "1", GITHUB_RUN_ID: "9" })).toBe("ci")
    expect(getGeneratedBy({ CI: "1", GITHUB_WORKFLOW: "", GITHUB_RUN_ID: "9" })).toBe("ci")
  })
})

describe("judgeAgreement()", () => {
  it("is unknown without a measured class, matches the same class, is close next door and differs further", () => {
    expect(judgeAgreement(null, "linear")).toBe("unknown")
    expect(judgeAgreement("linear", "linear")).toBe("matches")
    expect(judgeAgreement("constant", "logarithmic")).toBe("close")
    expect(judgeAgreement("logarithmic", "constant")).toBe("close")
    expect(judgeAgreement("linear", "linearithmic")).toBe("close")
    expect(judgeAgreement("constant", "linear")).toBe("differs")
    expect(judgeAgreement("cubic-or-worse", "linear")).toBe("differs")
    expect(judgeAgreement("quadratic", "cubic-or-worse")).toBe("close")
  })
})

describe("runSuite() measuring each tier", () => {
  it("records a completed entry per tier with its id, inputs and statistics", async () => {
    const results = await runSuite(
      getSuiteOf({ functions: [{ id: "sum", setup: (n: number) => n, run: (n: number) => n }] }),
      {
        sampling: getSampling(10, { instruments: getInstruments(10, [30]) }),
        root: process.cwd(),
      },
    )
    const entry = results.results["fn:sum"].tiers.n20
    expect(entry).toMatchObject({
      id: "fn:sum@n20",
      status: "completed",
      inputs: { item: 20 },
      heapDeltaBytes: 30,
      opsPerSecond: 100,
      configuration: { warmupIterations: 0, minIterations: 1, maxIterations: 1 },
    })
    expect(entry.durationMs).toEqual({
      minMs: 10,
      medianMs: 10,
      p95Ms: 10,
      maxMs: 10,
      stdDevMs: 0,
      iterations: 1,
      warmupIterations: 0,
    })
    expect(entry.cpuMs).toMatchObject({ medianMs: 4, iterations: 1 })
    expect(results.results["fn:sum"].area).toBe("function")
    expect(Object.keys(results.results["fn:sum"].tiers)).toEqual(["n20", "n40"])
  })

  it("takes the median heap delta, whatever order the samples came in", async () => {
    const run = async (deltas: number[]) => {
      const out = await runSuite(
        getSuiteOf({ functions: [{ id: "sum", run: () => 1 }], endToEnd: undefined }),
        {
          only: ["sum"],
          sampling: {
            ...getSampling(10, { minIterations: deltas.length, maxIterations: deltas.length }),
            instruments: getInstruments(10, deltas),
          },
          root: process.cwd(),
        },
      )
      return out.results["fn:sum"].tiers.n20.heapDeltaBytes as number
    }
    expect(await run([30, 10, 20])).toBe(20)
    expect(await run([40, 10, 30, 20])).toBe(30)
    expect(await run([7])).toBe(7)
  })

  it("has no throughput, and a zero heap median, when nothing was sampled", async () => {
    const results = await runSuite(getSuiteOf(), {
      only: ["sum"],
      sampling: getSampling(10, { maxIterations: 0 }),
      root: process.cwd(),
    })
    expect(results.results["fn:sum"].tiers.n20).toMatchObject({
      heapDeltaBytes: 0,
      opsPerSecond: null,
    })
    expect(results.results["fn:sum"].tiers.n20.durationMs.medianMs).toBe(0)
  })

  it("passes the context from setup to run, once per tier, and tears down after", async () => {
    const events: string[] = []
    await runSuite(
      getSuiteOf({
        tiers: [20],
        functions: [
          {
            id: "sum",
            setup: (n: number) => {
              events.push(`setup ${String(n)}`)
              return { n }
            },
            run: (ctx: { n: number }) => {
              events.push(`run ${String(ctx.n)}`)
            },
            teardown: (ctx: { n: number }) => {
              events.push(`teardown ${String(ctx.n)}`)
            },
          },
        ],
      }),
      {
        only: ["sum"],
        sampling: getSampling(10, { minIterations: 3, maxIterations: 3 }),
        root: process.cwd(),
      },
    )
    expect(events).toEqual(["setup 20", "run 20", "run 20", "run 20", "teardown 20"])
  })

  it("builds fresh state for every sample when the function asks for it, and not otherwise", async () => {
    const events: string[] = []
    const getFunctions = (fresh: unknown) => [
      {
        id: "sum",
        fresh,
        setup: () => events.push("setup"),
        run: () => events.push("run"),
        teardown: () => events.push("teardown"),
      },
    ]
    const options = {
      only: ["sum"],
      sampling: getSampling(10, { minIterations: 2, maxIterations: 2 }),
      root: process.cwd(),
    }
    await runSuite(getSuiteOf({ tiers: [20], functions: getFunctions(true) }), options)
    expect(events).toEqual(["setup", "run", "teardown", "setup", "run", "teardown"])
    for (const notFresh of [false, undefined, "yes", 1]) {
      events.length = 0
      await runSuite(getSuiteOf({ tiers: [20], functions: getFunctions(notFresh) }), options)
      expect(events, String(notFresh)).toEqual(["setup", "run", "run", "teardown"])
    }
  })

  it("tolerates a fresh function with no setup or teardown", async () => {
    const results = await runSuite(
      getSuiteOf({ tiers: [20], functions: [{ id: "sum", fresh: true, run: () => 1 }] }),
      {
        only: ["sum"],
        sampling: getSampling(10, { minIterations: 2, maxIterations: 2 }),
        root: process.cwd(),
      },
    )
    expect(results.results["fn:sum"].tiers.n20.status).toBe("completed")
    const plain = await runSuite(
      getSuiteOf({ tiers: [20], functions: [{ id: "sum", run: () => 1 }] }),
      {
        only: ["sum"],
        sampling: getSampling(10),
        root: process.cwd(),
      },
    )
    expect(plain.results["fn:sum"].tiers.n20.status).toBe("completed")
  })

  it("hands a variant's options to setup, and nothing for a function with none", async () => {
    const seen: unknown[][] = []
    await runSuite(
      getSuiteOf({
        tiers: [20],
        functions: [
          {
            id: "sum",
            variants: [{ name: "cold", options: { warm: false } }, { name: "warm" }],
            setup: (...args: unknown[]) => seen.push(args),
            run: () => 1,
          },
          { id: "other", setup: (...args: unknown[]) => seen.push(args), run: () => 1 },
        ],
      }),
      { only: ["sum", "other"], sampling: getSampling(10), root: process.cwd() },
    )
    const context = { variable: "item", values: { item: 20 } }
    expect(seen).toEqual([
      [20, { warm: false }, context],
      [20, undefined, context],
      [20, undefined, context],
    ])
  })

  describe("a function that depends on more than one variable", () => {
    const getMulti = (extra: Loose = {}) =>
      getSuiteOf({
        tiers: [20, 40],
        workload: { unit: "item", description: "One item.", typicalN: 40 },
        functions: [
          {
            id: "load",
            variants: [{ name: "cold" }],
            sweeps: [
              { variable: "width", baseValue: 3, expectedComplexity: "linear" },
              { variable: "depth", baseValue: 2, primaryValue: 10, tiers: [5, 15] },
            ],
            ...extra,
          },
        ],
      })

    it("measures each variable on its own, the others held at their base values", async () => {
      const seen: { n: number; context: unknown }[] = []
      const results = await runSuite(
        getMulti({
          setup: (n: number, _options: unknown, context: unknown) => {
            seen.push({ n, context })
          },
          run: () => 1,
        }),
        { only: ["load"], sampling: getSampling(10), root: process.cwd() },
      )
      expect(Object.keys(results.results)).toEqual([
        "fn:load@cold",
        "fn:load@cold#width",
        "fn:load@cold#depth",
      ])
      expect(Object.keys(results.results["fn:load@cold"].tiers)).toEqual(["n20", "n40"])
      expect(Object.keys(results.results["fn:load@cold#width"].tiers)).toEqual(["n20", "n40"])
      expect(Object.keys(results.results["fn:load@cold#depth"].tiers)).toEqual(["n5", "n15"])
      expect(seen).toEqual([
        { n: 20, context: { variable: "item", values: { item: 20, width: 3, depth: 2 } } },
        { n: 40, context: { variable: "item", values: { item: 40, width: 3, depth: 2 } } },
        { n: 20, context: { variable: "width", values: { item: 40, width: 20, depth: 2 } } },
        { n: 40, context: { variable: "width", values: { item: 40, width: 40, depth: 2 } } },
        { n: 5, context: { variable: "depth", values: { item: 10, width: 3, depth: 5 } } },
        { n: 15, context: { variable: "depth", values: { item: 10, width: 3, depth: 15 } } },
      ])
    })

    it("records the one variable swept as the input, and the others as held", async () => {
      const results = await runSuite(getMulti({ run: () => 1, setup: () => 1 }), {
        only: ["load"],
        sampling: getSampling(10),
        root: process.cwd(),
      })
      expect(results.results["fn:load@cold"].tiers.n20.inputs).toEqual({ item: 20 })
      expect(results.results["fn:load@cold"].tiers.n20.held).toEqual({ width: 3, depth: 2 })
      expect(results.results["fn:load@cold#width"].tiers.n20.inputs).toEqual({ width: 20 })
      expect(results.results["fn:load@cold#width"].tiers.n20.held).toEqual({ item: 40, depth: 2 })
      expect(results.results["fn:load@cold#depth"].tiers.n5.inputs).toEqual({ depth: 5 })
    })

    it("records what was held on a tier that failed too", async () => {
      const results = await runSuite(
        getMulti({
          run: () => {
            throw new Error("boom")
          },
        }),
        { only: ["load"], sampling: getSampling(10), root: process.cwd() },
      )
      const failed = results.results["fn:load@cold#width"].tiers.n20
      expect(failed.status).toBe("failed")
      expect(failed.held).toEqual({ item: 40, depth: 2 })
    })

    it("gives each variable its own documented growth class, and says which it varied", async () => {
      const results = await runSuite(
        getMulti({
          expectedComplexity: "constant",
          sweeps: [
            {
              variable: "width",
              baseValue: 3,
              expectedComplexity: "linear",
              complexityReason: "r",
            },
          ],
          run: () => 1,
          setup: () => 1,
        }),
        { only: ["load"], sampling: getSampling(10), root: process.cwd() },
      )
      const analysis = results.analysis.complexity
      expect(analysis["fn:load@cold"]).toMatchObject({ variable: "item", expected: "constant" })
      expect(analysis["fn:load@cold#width"]).toMatchObject({
        variable: "width",
        expected: "linear",
        expectedNotation: "O(n)",
      })
    })
  })

  it("leaves held out of the record of a function with only one variable", async () => {
    const results = await runSuite(getSuiteOf({ tiers: [20] }), {
      only: ["sum"],
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(results.results["fn:sum"].tiers.n20).not.toHaveProperty("held")
  })

  it("lets a function override the sampling for itself, keeping the rest", async () => {
    const results = await runSuite(
      getSuiteOf({
        tiers: [20],
        functions: [{ id: "sum", run: () => 1, sampling: { maxIterations: 1, minIterations: 1 } }],
      }),
      {
        only: ["sum"],
        sampling: getSampling(10, { minIterations: 3, maxIterations: 3 }),
        root: process.cwd(),
      },
    )
    expect(results.results["fn:sum"].tiers.n20.configuration).toMatchObject({
      minIterations: 1,
      maxIterations: 1,
      warmupIterations: 0,
    })
  })
})

describe("runSuite() a tier that fails", () => {
  const getFailing = async (thrown: () => never, extra: Loose = {}) => {
    const events: string[] = []
    const results = await runSuite(
      getSuiteOf({
        tiers: [20],
        functions: [{ id: "sum", run: thrown, teardown: () => events.push("teardown"), ...extra }],
      }),
      { only: ["sum"], sampling: getSampling(10), root: process.cwd() },
    )
    return { entry: results.results["fn:sum"].tiers.n20 as Loose, events }
  }

  it("records the error's name and message, keeps the other fields, and still tears down", async () => {
    class Custom extends Error {
      override name = "CustomError"
    }
    const { entry, events } = await getFailing(() => {
      throw new Custom("it broke")
    })
    expect(entry).toEqual({
      id: "fn:sum@n20",
      status: "failed",
      inputs: { item: 20 },
      error: { name: "CustomError", message: "it broke" },
    })
    expect(events).toEqual(["teardown"])
  })

  it("copes with anything being thrown", async () => {
    const getThrown = async (value: unknown) =>
      (
        await getFailing(() => {
          throw value
        })
      ).entry["error"]
    expect(await getThrown("boom")).toEqual({ name: "Error", message: "boom" })
    expect(await getThrown(null)).toEqual({ name: "Error", message: "null" })
    expect(await getThrown(undefined)).toEqual({ name: "Error", message: "undefined" })
    expect(await getThrown({ message: "m" })).toEqual({ name: "Error", message: "m" })
    expect(await getThrown({ name: "Named", message: "n" })).toEqual({
      name: "Named",
      message: "n",
    })
    expect(await getThrown({})).toEqual({ name: "Error", message: "[object Object]" })
  })

  it("records a failing setup the same way, and carries on with the other tiers", async () => {
    const results = await runSuite(
      getSuiteOf({
        tiers: [20, 40],
        functions: [
          {
            id: "sum",
            setup: (n: number) => {
              if (n === 20) throw new Error("no setup")
              return n
            },
            run: () => 1,
          },
        ],
      }),
      { only: ["sum"], sampling: getSampling(10), root: process.cwd() },
    )
    expect(results.results["fn:sum"].tiers.n20).toMatchObject({
      status: "failed",
      error: { message: "no setup" },
    })
    expect(results.results["fn:sum"].tiers.n40.status).toBe("completed")
  })
})

describe("runSuite() which groups it measures", () => {
  const getKeys = async (options: Loose, suite: Loose = getSuiteOf()) =>
    Object.keys(
      (await runSuite(suite, { sampling: getSampling(10), root: process.cwd(), ...options }))
        .results,
    )

  it("measures the end-to-end pair and every function by default, then derives the overhead", async () => {
    expect(await getKeys({})).toEqual([
      "end-to-end:baseline",
      "end-to-end:with-package",
      "fn:sum",
      "end-to-end:overhead",
    ])
    expect(await getKeys({ only: [] })).toEqual([
      "end-to-end:baseline",
      "end-to-end:with-package",
      "fn:sum",
      "end-to-end:overhead",
    ])
  })

  it("restricts to the ids it is given", async () => {
    expect(await getKeys({ only: ["sum"] })).toEqual(["fn:sum"])
    expect(await getKeys({ only: ["end-to-end"] })).toEqual([
      "end-to-end:baseline",
      "end-to-end:with-package",
      "end-to-end:overhead",
    ])
    const two = getSuiteOf({
      functions: [
        { id: "a", run: () => 1 },
        { id: "b", run: () => 1 },
        { id: "c", run: () => 1 },
      ],
    })
    expect(await getKeys({ only: ["a", "c"] }, two)).toEqual(["fn:a", "fn:c"])
  })

  it("names a group per variant, and one plain group when the variants list is empty", async () => {
    const variants = getSuiteOf({
      functions: [
        { id: "a", variants: [{ name: "x" }, { name: "y" }], run: () => 1 },
        { id: "b", variants: [], run: () => 1 },
      ],
    })
    expect(await getKeys({ only: ["a", "b"] }, variants)).toEqual(["fn:a@x", "fn:a@y", "fn:b"])
  })

  it("gives a function its own tier ladder when it declares one", async () => {
    const own = getSuiteOf({ functions: [{ id: "a", tiers: [5, 6, 7], run: () => 1 }] })
    const results = await runSuite(own, {
      only: ["a"],
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(Object.keys(results.results["fn:a"].tiers)).toEqual(["n5", "n6", "n7"])
  })

  it("reports progress as it goes", async () => {
    const messages: string[] = []
    await runSuite(getSuiteOf({ tiers: [20, 40] }), {
      sampling: getSampling(10),
      root: process.cwd(),
      onProgress: (m: string) => messages.push(m),
    })
    // The pair is measured tier by tier, interleaved, so both sides are announced at each size.
    expect(messages).toEqual([
      "end-to-end:baseline n=20",
      "end-to-end:with-package n=20",
      "end-to-end:baseline n=40",
      "end-to-end:with-package n=40",
      "fn:sum n=20",
      "fn:sum n=40",
    ])
  })

  it("measures the quick ladder when asked, with quick sampling unless told otherwise", async () => {
    const quickSuite = getSuiteOf({
      functions: [
        {
          id: "sum",
          run: () => 1,
          sampling: { warmupIterations: 0, minSampleMs: 0, instruments: getInstruments(10) },
        },
      ],
    })
    const results = await runSuite(quickSuite, { quick: true, only: ["sum"], root: process.cwd() })
    expect(results.metadata.tiers).toEqual(QUICK_TIERS)
    expect(Object.keys(results.results["fn:sum"].tiers)).toEqual(
      QUICK_TIERS.map((n: number) => `n${String(n)}`),
    )
    expect(results.results["fn:sum"].tiers.n20.configuration).toMatchObject({
      targetDurationMs: 80,
      maxIterations: 20,
    })
    const full = await runSuite(quickSuite, { only: ["sum"], root: process.cwd() })
    expect(full.metadata.tiers).toEqual([20, 40])
    expect(full.results["fn:sum"].tiers.n20.configuration).toMatchObject({
      targetDurationMs: 300,
      maxIterations: 60,
    })
  })
})

describe("runSuite() the end-to-end pair's sides", () => {
  const getPairSuite = (baseline: Loose, withPackage: Loose, tiers: number[] = [20]) =>
    getSuiteOf({
      tiers,
      endToEnd: { purpose: "x", baseline, withPackage },
    })

  it("builds a fresh side's state before every sample and tears it down after, warmups included", async () => {
    const events: string[] = []
    const results = await runSuite(
      getPairSuite(
        {
          fresh: true,
          setup: (n: number) => {
            events.push(`setup ${String(n)}`)
            return { n }
          },
          run: (ctx: { n: number }) => ctx.n,
          teardown: () => events.push("teardown"),
          sampling: { ...getSampling(10) },
        },
        // The pair's counts come from the with-package side (its sampling is applied last).
        {
          run: () => 2,
          sampling: {
            ...getSampling(25, { warmupIterations: 1, minIterations: 2, maxIterations: 2 }),
          },
        },
      ),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )
    // One warmup pair plus two counted pairs: three samples of the fresh side, each built and torn down.
    expect(events).toEqual(["setup 20", "teardown", "setup 20", "teardown", "setup 20", "teardown"])
    expect(results.results["end-to-end:baseline"].tiers.n20.durationMs.iterations).toBe(2)
  })

  it("builds a non-fresh side once per tier and tears it down after the tier, whatever truthy value `fresh` has", async () => {
    const events: string[] = []
    await runSuite(
      getPairSuite(
        { run: () => 1, sampling: { ...getSampling(10) } },
        {
          // Only `true` means fresh: any other value is the ordinary once-per-tier life cycle.
          fresh: 1,
          setup: () => events.push("setup"),
          run: () => 2,
          teardown: () => events.push("teardown"),
          sampling: {
            ...getSampling(25, { warmupIterations: 1, minIterations: 2, maxIterations: 2 }),
          },
        },
        [20, 40],
      ),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )
    expect(events).toEqual(["setup", "teardown", "setup", "teardown"])
  })

  it("records both sides of a tier as failed, with the error's name and message, when one side's setup throws", async () => {
    const results = await runSuite(
      getPairSuite(
        { run: () => 1, sampling: { ...getSampling(10) } },
        {
          setup: (n: number) => {
            if (n === 40) throw new RangeError("no state at 40")
            return undefined
          },
          run: () => 2,
          sampling: { ...getSampling(25) },
        },
        [20, 40],
      ),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )
    expect(results.results["end-to-end:baseline"].tiers.n20.status).toBe("completed")
    expect(results.results["end-to-end:baseline"].tiers.n40).toEqual({
      id: "end-to-end:baseline@n40",
      status: "failed",
      inputs: { item: 40 },
      error: { name: "RangeError", message: "no state at 40" },
    })
    expect(results.results["end-to-end:with-package"].tiers.n40).toEqual({
      id: "end-to-end:with-package@n40",
      status: "failed",
      inputs: { item: 40 },
      error: { name: "RangeError", message: "no state at 40" },
    })
    // A thrown non-error is recorded by its text, under the generic name.
    const thrown = await runSuite(
      getPairSuite(
        { run: () => 1, sampling: { ...getSampling(10) } },
        {
          setup: () => {
            throw "plain string"
          },
          run: () => 2,
          sampling: { ...getSampling(25) },
        },
      ),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )
    expect(thrown.results["end-to-end:with-package"].tiers.n20.error).toEqual({
      name: "Error",
      message: "plain string",
    })
  })

  it("lets the with-package side's sampling override the baseline's, and both override the run's", async () => {
    const results = await runSuite(
      getPairSuite(
        { run: () => 1, sampling: { ...getSampling(10, { minIterations: 2, maxIterations: 2 }) } },
        { run: () => 2, sampling: { ...getSampling(25, { minIterations: 3, maxIterations: 3 }) } },
      ),
      {
        only: ["end-to-end"],
        sampling: { minIterations: 7, maxIterations: 7 },
        root: process.cwd(),
      },
    )
    expect(results.results["end-to-end:baseline"].tiers.n20.durationMs.iterations).toBe(3)
    expect(results.results["end-to-end:with-package"].tiers.n20.durationMs.iterations).toBe(3)
  })
})

describe("runSuite() the end-to-end pair's tiers", () => {
  const getPair = (baseline: Loose, withPackage: Loose, tiers: number[], sampling: Loose = {}) =>
    runSuite(getSuiteOf({ tiers, endToEnd: { purpose: "x", baseline, withPackage } }), {
      only: ["end-to-end"],
      sampling,
      root: process.cwd(),
    })

  it("takes at least ten pairs at the suite's typical size and the asked minimum elsewhere", async () => {
    const results = await getPair(
      { run: () => 1, sampling: { instruments: getInstruments(10) } },
      { run: () => 2, sampling: { instruments: getInstruments(25) } },
      [20, 40],
      {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 60,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
    )
    expect(results.results["end-to-end:baseline"].tiers.n20.durationMs.iterations).toBe(10)
    expect(results.results["end-to-end:baseline"].tiers.n40.durationMs.iterations).toBe(1)
    // An asked minimum above ten is kept.
    const more = await getPair(
      { run: () => 1, sampling: { instruments: getInstruments(10) } },
      { run: () => 2, sampling: { instruments: getInstruments(25) } },
      [20],
      {
        warmupIterations: 0,
        minIterations: 12,
        maxIterations: 60,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
    )
    expect(more.results["end-to-end:with-package"].tiers.n20.durationMs.iterations).toBe(12)
  })

  it("names each tier entry by its group and size, records the inputs, and derives ops per second", async () => {
    const results = await getPair(
      { run: () => 1, sampling: { ...getSampling(10) } },
      { run: () => 2, sampling: { ...getSampling(25) } },
      [20],
    )
    const baseline = results.results["end-to-end:baseline"].tiers.n20
    const withPackage = results.results["end-to-end:with-package"].tiers.n20
    expect(baseline).toMatchObject({ id: "end-to-end:baseline@n20", inputs: { item: 20 } })
    expect(withPackage).toMatchObject({ id: "end-to-end:with-package@n20", inputs: { item: 20 } })
    expect(baseline.opsPerSecond).toBe(100)
    expect(withPackage.opsPerSecond).toBe(40)
    // A side too fast to time has no throughput, not an infinite one.
    const instant = await getPair(
      { run: () => 1, sampling: { ...getSampling(0) } },
      { run: () => 2, sampling: { ...getSampling(0) } },
      [20],
    )
    expect(instant.results["end-to-end:baseline"].tiers.n20.opsPerSecond).toBeNull()
  })

  it("times a fresh side by what its run reports, and needs no teardown", async () => {
    const results = await getPair(
      {
        fresh: true,
        setup: () => ({}),
        run: () => measureTimed(7),
        sampling: { ...getSampling(10) },
      },
      { run: () => 2, sampling: { ...getSampling(25) } },
      [20],
    )
    expect(results.results["end-to-end:baseline"].tiers.n20.durationMs.medianMs).toBe(7)
    expect(results.results["end-to-end:with-package"].tiers.n20.paired.medianMs).toBe(18)
  })

  it("records a thrown null as a plain error", async () => {
    const results = await getPair(
      { run: () => 1, sampling: { ...getSampling(10) } },
      {
        setup: () => {
          throw null
        },
        run: () => 2,
        sampling: { ...getSampling(25) },
      },
      [20],
    )
    expect(results.results["end-to-end:with-package"].tiers.n20.error).toEqual({
      name: "Error",
      message: "null",
    })
  })

  it("gives the overhead interval in points of the baseline, and none when the baseline is zero", async () => {
    const differences = [10, 14, 18, 22]
    const sequence = [...differences]
    const results = await getPair(
      { run: () => 1, sampling: { ...getSampling(10) } },
      {
        run: () => measureTimed(10 + (sequence.shift() ?? 0)),
        sampling: { ...getSampling(10, { minIterations: 4, maxIterations: 4 }) },
      },
      [20],
    )
    const stats = computePairedStats(differences)
    expect(results.analysis.endToEnd[0]).toMatchObject({
      overheadMs: stats.medianMs,
      overheadCi95Ms: stats.ci95Ms,
      overheadCi95Percent: ((stats.ci95Ms ?? 0) / 10) * 100,
      pairs: 4,
    })
    const zero = [...differences]
    const noBaseline = await getPair(
      { run: () => 1, sampling: { ...getSampling(0) } },
      {
        run: () => measureTimed(zero.shift() ?? 0),
        sampling: { ...getSampling(0, { minIterations: 4, maxIterations: 4 }) },
      },
      [20],
    )
    expect(noBaseline.analysis.endToEnd[0]).toMatchObject({
      overheadCi95Ms: stats.ci95Ms,
      overheadCi95Percent: null,
      overheadPercent: null,
    })
  })
})

describe("runSuite() the end-to-end overhead", () => {
  const run = (baselineStep: number, packageStep: number) =>
    runSuite(
      getSuiteOf({
        tiers: [20, 40],
        endToEnd: {
          purpose: "x",
          baseline: { run: () => 1, sampling: { ...getSampling(baselineStep) } },
          withPackage: { run: () => 2, sampling: { ...getSampling(packageStep) } },
        },
      }),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )

  it("is a derived group of what the package adds, at every size where it adds something", async () => {
    const results = await run(10, 25)
    expect(results.results["end-to-end:overhead"]).toEqual({
      area: "end-to-end",
      derived: true,
      tiers: {
        n20: {
          id: "end-to-end:overhead@n20",
          status: "completed",
          derived: true,
          inputs: { item: 20 },
          durationMs: { medianMs: 15 },
        },
        n40: {
          id: "end-to-end:overhead@n40",
          status: "completed",
          derived: true,
          inputs: { item: 40 },
          durationMs: { medianMs: 15 },
        },
      },
    })
    expect(results.analysis.endToEnd[0]).toMatchObject({
      n: 20,
      baselineMs: 10,
      withPackageMs: 25,
      overheadMs: 15,
      overheadPercent: 150,
      pairs: 1,
      overheadCi95Ms: null,
      overheadCi95Percent: null,
    })
    // The with-package tier carries the paired statistics the overhead was taken from.
    expect(results.results["end-to-end:with-package"].tiers.n20.paired).toEqual({
      pairs: 1,
      medianMs: 15,
      meanMs: 15,
      stdDevMs: 0,
      ci95Ms: null,
    })
    expect(results.results["end-to-end:baseline"].tiers.n20.paired).toBeUndefined()
    expect(results.results["end-to-end:with-package"].tiers.n20.configuration.interleaved).toBe(
      "abba",
    )
  })

  it("puts a 95% interval on the overhead once there are enough pairs, in ms and in points of the baseline", async () => {
    // Four pairs whose differences are 15, 15, 15, 15: a zero-width interval; the analysis row says so.
    const results = await runSuite(
      getSuiteOf({
        tiers: [20],
        endToEnd: {
          purpose: "x",
          baseline: { run: () => 1, sampling: { ...getSampling(10, { maxIterations: 4 }) } },
          withPackage: {
            run: () => 2,
            sampling: { ...getSampling(25, { minIterations: 4, maxIterations: 4 }) },
          },
        },
      }),
      { only: ["end-to-end"], sampling: {}, root: process.cwd() },
    )
    expect(results.analysis.endToEnd[0]).toMatchObject({
      pairs: 4,
      overheadMs: 15,
      overheadCi95Ms: 0,
      overheadCi95Percent: 0,
    })
    expect(results.analysis.cost.typical.overheadCi95Percent).toBe(0)
  })

  it("takes a tier list from the options, ahead of quick and the suite's own", async () => {
    const results = await runSuite(getSuiteOf({ tiers: [20, 40] }), {
      only: ["end-to-end"],
      tiers: [40],
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(Object.keys(results.results["end-to-end:baseline"].tiers)).toEqual(["n40"])
    expect(results.metadata.tiers).toEqual([40])
  })

  it("leaves out sizes where the package adds nothing, but still lists the group", async () => {
    const results = await run(25, 10)
    expect(results.results["end-to-end:overhead"]).toEqual({
      area: "end-to-end",
      derived: true,
      tiers: {},
    })
    const equal = await run(10, 10)
    expect(equal.results["end-to-end:overhead"].tiers).toEqual({})
  })

  it("is not derived when there is no end-to-end measurement at all", async () => {
    const results = await runSuite(getSuiteOf(), {
      only: ["sum"],
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(results.results["end-to-end:overhead"]).toBeUndefined()
    expect(results.analysis.endToEnd).toEqual([])
  })
})

describe("runSuite() the metadata", () => {
  it("records the schema, package, workload, tiers and cost rates", async () => {
    const results = await runSuite(getSuiteOf(), {
      sampling: getSampling(10),
      root: process.cwd(),
      rates: { vCpuHourUsd: 1 },
    })
    expect(results.metadata).toMatchObject({
      schemaVersion: 4,
      package: { name: "demo", version: "1.2.3" },
      workload: { unit: "item", description: "One item.", typicalN: 20 },
      tiers: [20, 40],
      costRates: { ...DEFAULT_RATES, vCpuHourUsd: 1 },
      generatedBy: getGeneratedBy(process.env),
      versions: { demo: "1.2.3" },
    })
    expect(results.metadata.environment.nodeVersion).toBe(process.version)
    expect(Object.keys(results.metadata.git).sort()).toEqual(["gitBranch", "gitCommit", "gitDirty"])
    const unrated = await runSuite(getSuiteOf(), { sampling: getSampling(10), root: process.cwd() })
    expect(unrated.metadata.costRates).toEqual(DEFAULT_RATES)
  })

  it("has no versions entry for a package without a version", async () => {
    const results = await runSuite(getSuiteOf({ package: { name: "demo" } }), {
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(results.metadata.versions).toEqual({})
    const empty = await runSuite(getSuiteOf({ package: { name: "demo", version: "" } }), {
      sampling: getSampling(10),
      root: process.cwd(),
    })
    expect(empty.metadata.versions).toEqual({})
  })

  it("times the suite from the clock it is given", async () => {
    const times = [new Date("2026-01-01T00:00:00.000Z"), new Date("2026-01-01T00:00:01.234Z")]
    let call = 0
    const results = await runSuite(getSuiteOf(), {
      sampling: getSampling(10),
      root: process.cwd(),
      now: () => times[call++] ?? times[1]!,
    })
    expect(results.metadata.timing).toEqual({
      startedAtUtc: "2026-01-01T00:00:00.000Z",
      finishedAtUtc: "2026-01-01T00:00:01.234Z",
      totalSuiteDurationMs: 1234,
    })
    const real = await runSuite(getSuiteOf(), { sampling: getSampling(10), root: process.cwd() })
    expect(real.metadata.timing.startedAtUtc).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    expect(real.metadata.timing.totalSuiteDurationMs).toBeGreaterThanOrEqual(0)
  })

  it("measures the bundle files it is told to, relative to the root, and none by default", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "ipc-run-bundle-"))
    ROOTS.push(root)
    mkdirSync(path.join(root, "dist"))
    writeFileSync(path.join(root, "dist/index.js"), "export const x = 1\n")
    const none = await runSuite(getSuiteOf(), { sampling: getSampling(10), root })
    expect(none.metadata.bundleSizes).toEqual({})
    const fromSuite = await runSuite(
      getSuiteOf({ package: { name: "demo", bundleFiles: ["dist/index.js"] } }),
      { sampling: getSampling(10), root },
    )
    expect(Object.keys(fromSuite.metadata.bundleSizes)).toEqual(["dist/index.js"])
    expect(fromSuite.metadata.bundleSizes["dist/index.js"].bytes).toBe(19)
    const fromOptions = await runSuite(
      getSuiteOf({ package: { name: "demo", bundleFiles: ["dist/index.js"] } }),
      {
        sampling: getSampling(10),
        root,
        bundleFiles: ["dist/other.js"],
      },
    )
    expect(fromOptions.metadata.bundleSizes).toEqual({
      "dist/other.js": { bytes: null, gzipBytes: null },
    })
    const viaCwd = await runSuite(getSuiteOf(), {
      sampling: getSampling(10),
      bundleFiles: ["package.json"],
    })
    expect(viaCwd.metadata.bundleSizes["package.json"].bytes).toBeGreaterThan(0)
  })
})

// ---- analyze() ----

const getEntry = (n: number, medianMs: number, extra: Loose = {}) => ({
  id: `g@n${String(n)}`,
  status: "completed",
  inputs: { items: n },
  durationMs: { medianMs },
  cpuMs: { medianMs: 0 },
  heapDeltaBytes: 0,
  ...extra,
})
// Raw results data, as results.json holds it: a test can put any tier entry in, a failed one included.
const getLadder = (f: (n: number) => number, ns = [10, 20, 40, 80, 160]): Record<string, Loose> =>
  Object.fromEntries(ns.map((n) => [`n${String(n)}`, getEntry(n, f(n))]))
const getFnGroup = (tiers: Loose) => ({ area: "function", tiers })
const getE2eGroup = (tiers: Loose) => ({ area: "end-to-end", tiers })

describe("analyze() complexity", () => {
  const suite = {
    workload: { typicalN: 40 },
    functions: [
      {
        id: "sum",
        expectedComplexity: "linear",
        complexityReason: "scans once",
        variants: [
          { name: "fast", expectedComplexity: "constant", complexityReason: "skips" },
          { name: "plain" },
        ],
      },
      { id: "sum-two", expectedComplexity: "quadratic", complexityReason: "nested" },
    ],
  }
  const getAnalyzed = (results: Loose) =>
    analyze({ suite, results, tiers: [10, 20, 40, 80, 160] }).complexity

  it("classifies every measured group and sets the documented expectation against it", () => {
    const complexity = getAnalyzed({
      "fn:sum": getFnGroup(getLadder((n) => n * 0.1)),
      "fn:sum@fast": getFnGroup(getLadder((n) => n * 0.1)),
      "fn:sum@plain": getFnGroup(getLadder((n) => n * 0.1)),
      "fn:sum-two": getFnGroup(getLadder(() => 5)),
      "end-to-end:baseline": getE2eGroup(getLadder((n) => n * 0.1)),
    })
    expect(Object.keys(complexity)).toEqual([
      "fn:sum",
      "fn:sum@fast",
      "fn:sum@plain",
      "fn:sum-two",
      "end-to-end:baseline",
    ])
    expect(complexity["fn:sum"]).toMatchObject({
      class: "linear",
      rSquared: 1,
      notation: "O(n)",
      points: 5,
      expected: "linear",
      expectedNotation: "O(n)",
      agreement: "matches",
    })
    expect(complexity["fn:sum"]?.exponent).toBeCloseTo(1, 9)
    expect(complexity["fn:sum@fast"]).toMatchObject({
      expected: "constant",
      expectedNotation: "O(1)",
      agreement: "differs",
    })
    expect(complexity["fn:sum@plain"]).toMatchObject({ expected: "linear", agreement: "matches" })
    expect(complexity["fn:sum-two"]).toMatchObject({
      class: "constant",
      expected: "quadratic",
      expectedNotation: "O(n²)",
      agreement: "differs",
    })
    expect(Object.keys(complexity["end-to-end:baseline"] ?? {}).sort()).toEqual([
      "class",
      "exponent",
      "notation",
      "points",
      "rSquared",
      "variable",
    ])
  })

  it("records what the suite says it covers, so a check can read it without importing the suite", () => {
    const covered = {
      workload: { unit: "item", typicalN: 40 },
      notBenchmarked: { other: "Costed by sum." },
      functions: [
        {
          id: "sum",
          expectedComplexity: "linear",
          complexityReason: "r",
          covers: { sum: { a: "swept" } },
        },
        { id: "plain", expectedComplexity: "linear", complexityReason: "r" },
      ],
    }
    expect(analyze({ suite: covered, results: {}, tiers: [10] }).coverage).toEqual({
      benchmarks: [{ id: "sum", covers: { sum: { a: "swept" } } }],
      notBenchmarked: { other: "Costed by sum." },
    })
    expect(
      analyze({
        suite: { ...covered, notBenchmarked: undefined, functions: [] },
        results: {},
        tiers: [10],
      }).coverage,
    ).toEqual({ benchmarks: [], notBenchmarked: {} })
  })

  it("records which variable a group varies, defaulting to the suite's unit", () => {
    const wrapWithUnit = (results: Loose) =>
      analyze({
        suite: {
          workload: { unit: "item", typicalN: 40 },
          functions: [
            {
              id: "load",
              expectedComplexity: "constant",
              complexityReason: "r",
              sweeps: [
                { variable: "width", expectedComplexity: "quadratic", complexityReason: "w" },
              ],
            },
          ],
        },
        results,
        tiers: [10, 20, 40, 80, 160],
      }).complexity
    const complexity = wrapWithUnit({
      "fn:load": getFnGroup(getLadder(() => 5)),
      "fn:load#width": getFnGroup(getLadder((n) => n * n)),
      "end-to-end:baseline": getE2eGroup(getLadder(() => 5)),
      "fn:unknown#depth": getFnGroup(getLadder(() => 5)),
    })
    expect(complexity["fn:load"]).toMatchObject({ variable: "item", expected: "constant" })
    expect(complexity["fn:load#width"]).toMatchObject({
      variable: "width",
      expected: "quadratic",
      agreement: "matches",
    })
    expect(complexity["end-to-end:baseline"]?.variable).toBe("item")
    expect(complexity["fn:unknown#depth"]).toMatchObject({ variable: "depth" })
    expect(complexity["fn:unknown#depth"]).not.toHaveProperty("expected")
  })

  it("keeps what is needed to explain a group whose class could not be determined", () => {
    const complexity = getAnalyzed({
      "fn:sum": getFnGroup({
        n10: getEntry(10, 1),
        n20: {
          id: "x",
          status: "failed",
          inputs: { items: 20 },
          error: { name: "E", message: "boom" },
        },
        n40: { id: "y", status: "skipped", inputs: { items: 40 }, reason: "too slow" },
        n80: { id: "z", status: "failed", inputs: { items: 80 } },
        n160: getEntry(160, 0),
      }),
      "fn:sum@fast": getFnGroup({ n10: getEntry(10, 1), n20: getEntry(10, 2) }),
      "fn:sum@plain": getFnGroup(getLadder((n) => (n < 80 ? 1 : 100))),
      "fn:sum-two": getFnGroup(getLadder((n) => n)),
    })
    expect(complexity["fn:sum"]).toMatchObject({
      class: null,
      reason: "insufficient-data",
      points: 1,
      discarded: [{ tier: "n160", why: "its time was zero, below the timer's resolution" }],
      unmeasured: [
        { tier: "n20", status: "failed", message: "boom" },
        { tier: "n40", status: "skipped", message: "too slow" },
        { tier: "n80", status: "failed" },
      ],
    })
    expect(complexity["fn:sum"]?.unmeasured[2]).not.toHaveProperty("message")
    expect(complexity["fn:sum@fast"]).toMatchObject({ reason: "no-size-variation", size: 10 })
    expect(complexity["fn:sum@fast"]).not.toHaveProperty("discarded")
    expect(complexity["fn:sum@plain"]).toMatchObject({ reason: "poor-fit", minRSquared: 0.8 })
    expect(complexity["fn:sum@plain"]).not.toHaveProperty("size")
    for (const key of ["discarded", "size", "unmeasured", "minRSquared"]) {
      expect(complexity["fn:sum-two"]).not.toHaveProperty(key)
    }
  })

  it("lists nothing discarded when every unusable size was a failure", () => {
    const complexity = getAnalyzed({
      "fn:sum": getFnGroup({
        n10: getEntry(10, 1),
        n20: {
          id: "x",
          status: "failed",
          inputs: { items: 20 },
          error: { name: "E", message: "m" },
        },
      }),
    })
    expect(complexity["fn:sum"]).not.toHaveProperty("discarded")
    expect(complexity["fn:sum"]?.unmeasured).toHaveLength(1)
  })

  it("skips derived groups, and says why a group could not be classified", () => {
    const complexity = getAnalyzed({
      "end-to-end:overhead": { area: "end-to-end", derived: true, tiers: getLadder((n) => n) },
      "fn:sum": getFnGroup({ n10: getEntry(10, 1) }),
    })
    expect(Object.keys(complexity)).toEqual(["fn:sum"])
    expect(complexity["fn:sum"]).toEqual({
      class: null,
      exponent: null,
      rSquared: null,
      reason: "insufficient-data",
      notation: null,
      points: 1,
      expected: "linear",
      expectedNotation: "O(n)",
      agreement: "unknown",
    })
  })

  it("ignores failed tiers when classifying", () => {
    const tiers = getLadder((n) => n * 0.1)
    tiers["n10"] = {
      id: "x",
      status: "failed",
      inputs: { items: 10 },
      error: { name: "E", message: "m" },
    }
    expect(getAnalyzed({ "fn:sum": getFnGroup(tiers) })["fn:sum"]).toMatchObject({
      class: "linear",
      points: 4,
    })
  })

  it("does not mistake one function id for another that starts with it", () => {
    const complexity = getAnalyzed({
      "fn:sum-two": getFnGroup(getLadder(() => 5)),
      "fn:summary": getFnGroup(getLadder(() => 5)),
    })
    expect(complexity["fn:sum-two"]).toMatchObject({ expected: "quadratic" })
    expect(complexity["fn:summary"]).not.toHaveProperty("expected")
  })
})

describe("analyze() end to end", () => {
  const rates = { vCpuHourUsd: 0.05 }
  const getSide = (rows: Record<number, [number, number, number]>, status = "completed") =>
    getE2eGroup(
      Object.fromEntries(
        Object.entries(rows).map(([n, [ms, cpu, heap]]) => [
          `n${n}`,
          {
            ...getEntry(Number(n), ms, { cpuMs: { medianMs: cpu }, heapDeltaBytes: heap }),
            status,
          },
        ]),
      ),
    )
  const suite = { workload: { typicalN: 20 }, functions: [] }

  it("takes the overhead at each size both sides completed, never below zero", () => {
    const { endToEnd } = analyze({
      suite,
      tiers: [20, 40, 80],
      rates,
      results: {
        "end-to-end:baseline": getSide({ 20: [10, 2, 100], 40: [30, 5, 50], 80: [10, 1, 1] }),
        "end-to-end:with-package": getSide({ 20: [25, 5, 400], 40: [20, 3, 10] }),
      },
    })
    expect(endToEnd.map((row: Loose) => row["n"])).toEqual([20, 40])
    expect(endToEnd[0]).toEqual({
      n: 20,
      baselineMs: 10,
      withPackageMs: 25,
      overheadMs: 15,
      overheadPercent: 150,
      overheadCi95Ms: null,
      overheadCi95Percent: null,
      pairs: null,
      overheadCpuMs: 3,
      overheadHeapBytes: 300,
      cost: estimateCost({ wallMs: 15, cpuMs: 3, heapBytes: 300 }, rates),
    })
    expect(endToEnd[1]).toMatchObject({
      overheadMs: 0,
      overheadCpuMs: 0,
      overheadHeapBytes: 0,
      overheadPercent: 0,
    })
  })

  it("has no percentage when the baseline took no time, and skips a failed side", () => {
    const { endToEnd } = analyze({
      suite,
      tiers: [20, 40],
      results: {
        "end-to-end:baseline": getSide({ 20: [0, 0, 0], 40: [5, 0, 0] }),
        "end-to-end:with-package": {
          area: "end-to-end",
          tiers: {
            n20: getEntry(20, 4, { cpuMs: { medianMs: 0 } }),
            n40: { id: "x", status: "failed", inputs: {}, error: { name: "E", message: "m" } },
          },
        },
      },
    })
    expect(endToEnd).toHaveLength(1)
    expect(endToEnd[0]).toMatchObject({ n: 20, overheadMs: 4, overheadPercent: null })
  })

  it("is empty without either side", () => {
    expect(
      analyze({
        suite,
        tiers: [20],
        results: { "end-to-end:baseline": getSide({ 20: [1, 0, 0] }) },
      }).endToEnd,
    ).toEqual([])
    expect(
      analyze({
        suite,
        tiers: [20],
        results: { "end-to-end:with-package": getSide({ 20: [1, 0, 0] }) },
      }).endToEnd,
    ).toEqual([])
    expect(analyze({ suite, tiers: [20], results: {} }).endToEnd).toEqual([])
  })
})

describe("analyze() contribution", () => {
  const fns = [
    { id: "a", inEndToEnd: { callsPerOperation: 3, description: "three calls" } },
    {
      id: "b",
      variants: [{ name: "v1" }, { name: "v2" }],
      inEndToEnd: {
        callsPerOperation: (n: number) => n / 10,
        description: "per ten",
        includes: ["a", "ghost"],
      },
    },
    {
      id: "c",
      variants: [{ name: "v1" }, { name: "v2" }],
      inEndToEnd: { variant: "v2", callsPerOperation: 1, description: "second" },
    },
    { id: "d", inEndToEnd: undefined },
    { id: "e", inEndToEnd: { callsPerOperation: 1, description: "missing group" } },
    { id: "f", variants: [], inEndToEnd: { callsPerOperation: 1, description: "no variants" } },
  ]
  const suite = { workload: { typicalN: 20 }, functions: fns }
  const getE2e = (rows: Record<number, number>) =>
    getE2eGroup(
      Object.fromEntries(Object.entries(rows).map(([n, ms]) => [`n${n}`, getEntry(Number(n), ms)])),
    )
  const results = {
    "end-to-end:baseline": getE2e({ 20: 10, 40: 10 }),
    "end-to-end:with-package": getE2e({ 20: 100, 40: 0 }),
    "fn:a": getFnGroup(getLadder(() => 2, [20, 40])),
    "fn:b@v1": getFnGroup(getLadder(() => 5, [20, 40])),
    "fn:c@v2": getFnGroup(getLadder(() => 4, [20])),
    "fn:f": getFnGroup(getLadder(() => 1, [20])),
  }
  const getContributionOf = () => analyze({ suite, results, tiers: [20, 40] }).contribution

  it("lists each function that is part of the operation, with its group and description", () => {
    const contribution = getContributionOf()
    expect(contribution.map((c: Loose) => [c["id"], c["group"], c["description"]])).toEqual([
      ["a", "fn:a", "three calls"],
      ["b", "fn:b@v1", "per ten"],
      ["c", "fn:c@v2", "second"],
      ["e", "fn:e", "missing group"],
      ["f", "fn:f", "no variants"],
    ])
    expect(contribution[3]?.rows).toEqual([])
  })

  it("estimates time as the function's median times its calls per operation", () => {
    const contribution = getContributionOf()
    expect(contribution[0]?.rows).toEqual([
      { n: 20, calls: 3, estimatedMs: 6, exclusiveMs: 6, shareOfTotal: 0.06 },
      { n: 40, calls: 3, estimatedMs: 6, exclusiveMs: 6, shareOfTotal: null },
    ])
  })

  it("subtracts the time of the functions it includes, never below zero, ignoring unknown ones", () => {
    const contribution = getContributionOf()
    expect(contribution[1]?.rows).toEqual([
      { n: 20, calls: 2, estimatedMs: 10, exclusiveMs: 4, shareOfTotal: 0.04 },
      { n: 40, calls: 4, estimatedMs: 20, exclusiveMs: 14, shareOfTotal: null },
    ])
    const small = analyze({
      suite,
      tiers: [20],
      results: {
        ...results,
        "fn:a": getFnGroup(getLadder(() => 100, [20])),
        "fn:b@v1": getFnGroup(getLadder(() => 1, [20])),
      },
    }).contribution[1]?.rows[0]
    expect(small).toMatchObject({ estimatedMs: 2, exclusiveMs: 0 })
  })

  it("follows the variant named in inEndToEnd, only at sizes it was measured", () => {
    const contribution = getContributionOf()
    expect(contribution[2]?.rows).toEqual([
      { n: 20, calls: 1, estimatedMs: 4, exclusiveMs: 4, shareOfTotal: 0.04 },
    ])
  })

  it("counts an included function that was not measured at that size as nothing", () => {
    const partial = analyze({
      suite,
      tiers: [20, 40],
      results: { ...results, "fn:a": getFnGroup(getLadder(() => 2, [20])) },
    }).contribution[1]?.rows
    expect(partial?.[1]).toMatchObject({ n: 40, estimatedMs: 20, exclusiveMs: 20 })
  })
})

describe("analyze() cost", () => {
  const getE2e = (rows: Record<number, number>) =>
    getE2eGroup(
      Object.fromEntries(Object.entries(rows).map(([n, ms]) => [`n${n}`, getEntry(Number(n), ms)])),
    )
  const results = {
    "end-to-end:baseline": getE2e({ 20: 1, 40: 1, 80: 1 }),
    "end-to-end:with-package": getE2e({ 20: 2, 40: 3, 80: 5 }),
  }
  const getCostOf = (typicalN: number, tiers = [20, 40, 80], from: Loose = results) =>
    analyze({ suite: { workload: { typicalN }, functions: [] }, results: from, tiers }).cost

  it("is at the size nearest the typical one, with the largest size measured", () => {
    const near = getCostOf(45)
    expect(near.typicalN).toBe(40)
    expect(near.typical).toMatchObject({ n: 40, overheadMs: 2 })
    expect(near.largest).toMatchObject({ n: 80 })
    expect(getCostOf(1000).typicalN).toBe(80)
    expect(getCostOf(1).typicalN).toBe(20)
    expect(getCostOf(60).typicalN).toBe(40)
  })

  it("falls back to the nearest tier, then to the typical size itself, when nothing was measured", () => {
    const none = getCostOf(45, [20, 40, 80], {})
    expect(none).toEqual({ typicalN: 40, typical: undefined, largest: undefined })
    expect(getCostOf(45, [], {})).toEqual({ typicalN: 45, typical: undefined, largest: undefined })
    expect(getCostOf(70, [20, 80, 40], {}).typicalN).toBe(80)
  })
})
