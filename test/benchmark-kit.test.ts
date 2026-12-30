import { describe, expect, it } from "vitest"
import {
  COMPLEXITY_NOTATION,
  DEFAULT_RATES,
  MAX_SENTENCE_WORDS,
  QUICK_TIERS,
  STANDARD_TIERS,
  SuiteDefinitionError,
  judgeAgreement,
  analyze,
  computeDurationStats,
  defineSuite,
  estimateCost,
  getExpectation,
  getLongSentence,
  formatGroupName,
  parseGroup,
  formatBytes,
  formatMs,
  formatUsd,
  computePercentile,
  renderReport,
  runSuite,
  sample,
  formatTierName,
  measureTimed,
  validateResults,
  validateTiers,
} from "../scripts/benchmark/kit/index.mjs"
import type { Suite } from "../scripts/benchmark/kit/index.mjs"

const LONG = "A sufficiently long and honest explanation."

function getValidSuite(overrides: Partial<Suite> = {}): Suite {
  return {
    package: { name: "demo", version: "1.2.3" },
    workload: { unit: "item", description: "One item processed per unit of n.", typicalN: 640 },
    endToEnd: {
      purpose: LONG,
      baseline: { description: LONG, setup: (n) => n, run: (n) => n },
      withPackage: {
        description: LONG,
        setup: (n) => n,
        run: (n) => {
          let total = 0
          for (let i = 0; i < (n as number); i += 1) total += i
          return total
        },
      },
      variables: [{ name: "items", how: "swept", description: "The tier axis." }],
    },
    functions: [
      {
        id: "sum",
        name: "sum",
        why: LONG,
        poorPerformanceMeans: LONG,
        expectedComplexity: "linear",
        complexityReason: LONG,
        variables: [{ name: "items", how: "swept", description: "The tier axis." }],
        inEndToEnd: { callsPerOperation: 1, description: "Called once per operation." },
        setup: (n) => n,
        run: (n) => {
          let total = 0
          for (let i = 0; i < (n as number); i += 1) total += i
          return total
        },
      },
    ],
    ...overrides,
  }
}

describe("tiers", () => {
  it("is the ten-point doubling ladder, with a five-point quick ladder", () => {
    expect(STANDARD_TIERS).toEqual([20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240])
    expect(QUICK_TIERS).toEqual([20, 40, 80, 160, 320])
    expect(formatTierName(640)).toBe("n640")
  })
  it("validates a tier list", () => {
    expect(validateTiers(STANDARD_TIERS)).toEqual([])
    expect(validateTiers([1, 2, 3])).toEqual([
      "tiers must list at least 4 sizes, or the growth rate (big-O) cannot be estimated. Add more sizes",
    ])
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(validateTiers("x")).toHaveLength(1)
    expect(validateTiers([1, 2, 3, 4.5])).toEqual([
      "tiers must all be positive integers. Replace the others with positive integers",
    ])
    expect(validateTiers([1, 2, 3, 0])).toContain(
      "tiers must all be positive integers. Replace the others with positive integers",
    )
    expect(validateTiers([1, 2, 2, 3])).toEqual([
      "tiers must be strictly ascending. Sort them and remove duplicates",
    ])
    expect(validateTiers([1, 3, 2, 4])).toEqual([
      "tiers must be strictly ascending. Sort them and remove duplicates",
    ])
  })
})

describe("measure", () => {
  it("computes percentiles, tolerating an empty list", () => {
    expect(computePercentile([], 0.5)).toBe(0)
    expect(computePercentile([1, 2, 3, 4], 0.5)).toBe(3)
    expect(computePercentile([1, 2, 3, 4], 0.95)).toBe(4)
    expect(computePercentile([1, 2, 3, 4], 0)).toBe(1)
  })
  it("computes duration statistics", () => {
    const stats = computeDurationStats([4, 1, 3, 2], 2)
    expect(stats).toMatchObject({
      minMs: 1,
      medianMs: 3,
      maxMs: 4,
      iterations: 4,
      warmupIterations: 2,
    })
    expect(stats.stdDevMs).toBeCloseTo(1.118, 3)
    expect(computeDurationStats([], 0)).toEqual({
      minMs: 0,
      medianMs: 0,
      p95Ms: 0,
      maxMs: 0,
      stdDevMs: 0,
      iterations: 0,
      warmupIterations: 0,
    })
  })
  it("honours min/max iterations and warmup, and reports the configuration", async () => {
    let calls = 0
    const result = await sample(
      () => {
        calls += 1
      },
      {
        warmupIterations: 1,
        minIterations: 3,
        maxIterations: 3,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
    )
    expect(result.wallMs).toHaveLength(3)
    expect(result.cpuMs).toHaveLength(3)
    expect(result.heapDeltaBytes).toHaveLength(3)
    expect(calls).toBe(4)
    expect(result.configuration).toMatchObject({
      warmupIterations: 1,
      minIterations: 3,
      maxIterations: 3,
      batchSize: 1,
    })
  })
  it("records a duration reported with measureTimed(), but never reads a plain returned number as a time", async () => {
    const reported = await sample(() => measureTimed(7), {
      warmupIterations: 0,
      minIterations: 2,
      maxIterations: 2,
      targetDurationMs: 0,
      minSampleMs: 0,
    })
    expect(reported.wallMs).toEqual([7, 7])
    const plain = await sample(() => 7, {
      warmupIterations: 0,
      minIterations: 1,
      maxIterations: 1,
      targetDurationMs: 0,
      minSampleMs: 0,
    })
    expect(plain.wallMs[0]).toBeLessThan(5)
    const nonFinite = await sample(() => measureTimed(Number.NaN), {
      warmupIterations: 0,
      minIterations: 1,
      maxIterations: 1,
      targetDurationMs: 0,
      minSampleMs: 0,
    })
    expect(nonFinite.wallMs[0]).toBeLessThan(5)
    const otherObject = await sample(() => ({ a: 1 }), {
      warmupIterations: 0,
      minIterations: 1,
      maxIterations: 1,
      targetDurationMs: 0,
      minSampleMs: 0,
    })
    expect(otherObject.wallMs[0]).toBeLessThan(5)
    const nothing = await sample(() => null, {
      warmupIterations: 0,
      minIterations: 1,
      maxIterations: 1,
      targetDurationMs: 0,
      minSampleMs: 0,
    })
    expect(nothing.wallMs[0]).toBeLessThan(5)
  })
  it("batches operations faster than minSampleMs and divides the result", async () => {
    let calls = 0
    const result = await sample(
      () => {
        calls += 1
      },
      {
        warmupIterations: 2,
        minIterations: 3,
        maxIterations: 3,
        targetDurationMs: 0,
        minSampleMs: 5,
      },
    )
    expect(result.configuration["batchSize"]).toBeGreaterThan(1)
    expect(calls).toBeGreaterThan(10)
  })
  it("never batches when state must be prepared fresh, and runs prepare/release around every sample", async () => {
    const events: string[] = []
    const result = await sample(
      () => {
        events.push("run")
      },
      {
        warmupIterations: 0,
        minIterations: 2,
        maxIterations: 2,
        targetDurationMs: 0,
        minSampleMs: 50,
        prepare: () => {
          events.push("prepare")
        },
        release: () => {
          events.push("release")
        },
      },
    )
    expect(result.configuration["batchSize"]).toBe(1)
    expect(events).toEqual(["prepare", "run", "release", "prepare", "run", "release"])
  })
  it("keeps sampling until the target duration when below maxIterations", async () => {
    const result = await sample(() => new Promise((resolve) => setTimeout(resolve, 2)), {
      warmupIterations: 0,
      minIterations: 1,
      maxIterations: 1000,
      targetDurationMs: 300,
      minSampleMs: 0,
    })
    // More than `minIterations` (1) proves sampling continued towards the target; the exact count
    // depends on the platform's timer granularity and on load (a 2 ms timer can take tens of
    // milliseconds beside a full gate), so the target is generous and the count is not pinned tighter.
    expect(result.wallMs.length).toBeGreaterThan(1)
    expect(result.wallMs.length).toBeLessThan(1000)
  })
})

describe("cost model", () => {
  it("prices CPU-priced and duration-and-memory-priced compute, plus the throughput ceiling", () => {
    const cost = estimateCost({ wallMs: 10, cpuMs: 5, heapBytes: 0 })
    expect(cost.lowUsdPerMillion).toBeCloseTo((0.005 / 3600) * DEFAULT_RATES.vCpuHourUsd * 1e6, 12)
    expect(cost.highUsdPerMillion).toBeCloseTo(
      0.01 * (128 / 1024) * DEFAULT_RATES.gbSecondUsd * 1e6,
      12,
    )
    expect(cost.opsPerSecondPerCore).toBe(100)
  })
  it("reserves the larger of the platform minimum and the heap, and honours overridden rates", () => {
    const big = estimateCost(
      { wallMs: 1000, cpuMs: 0, heapBytes: 1024 * 1024 * 1024 },
      { gbSecondUsd: 1 },
    )
    expect(big.highUsdPerMillion).toBeCloseTo(1 * 1 * 1 * 1e6, 3)
    const small = estimateCost(
      { wallMs: 1000, cpuMs: 0, heapBytes: 1024 },
      { gbSecondUsd: 1, minMemoryMb: 1024 },
    )
    expect(small.highUsdPerMillion).toBeCloseTo(1e6, 3)
    expect(estimateCost({ wallMs: 0, cpuMs: 0 }).opsPerSecondPerCore).toBe(Infinity)
  })
  it("formats dollars compactly", () => {
    expect(formatUsd(Number.NaN)).toBe("n/a")
    expect(formatUsd(0)).toBe("$0")
    expect(formatUsd(12.345)).toBe("$12.35")
    expect(formatUsd(1)).toBe("$1.00")
    expect(formatUsd(0.0123)).toBe("$0.012")
    expect(formatUsd(0.01)).toBe("$0.010")
    expect(formatUsd(0.0000045)).toBe("$0.0000045")
    expect(formatUsd(0.0000002)).toBe("$0.0000002")
  })
})

describe("defineSuite()", () => {
  it("accepts a fully documented suite and applies defaults", () => {
    const suite = defineSuite(getValidSuite())
    expect(suite.tiers).toEqual(STANDARD_TIERS)
    expect(Object.isFrozen(suite)).toBe(true)
  })
  it("defaults typicalN to 640 and rejects one that is not a tier", () => {
    const noTypical = getValidSuite()
    delete (noTypical.workload as { typicalN?: number }).typicalN
    expect((defineSuite(noTypical).workload as { typicalN: number }).typicalN).toBe(640)
    expect(() =>
      defineSuite(getValidSuite({ workload: { unit: "item", description: LONG, typicalN: 7 } })),
    ).toThrow("workload.typicalN (7) must be one of the tiers.")
  })
  it("rejects undocumented or placeholder documentation, listing every problem at once", () => {
    const bad = getValidSuite()
    bad.functions[0] = {
      ...bad.functions[0]!,
      why: "todo",
      poorPerformanceMeans: "",
      complexityReason: "x",
      expectedComplexity: "fast" as never,
      variables: [],
    }
    try {
      defineSuite(bad)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(SuiteDefinitionError)
      const { problems } = error as SuiteDefinitionError
      expect(problems.join("\n")).toContain(
        "functions[0] (sum).why (why this is benchmarked) must be a real explanation",
      )
      expect(problems.join("\n")).toContain("poorPerformanceMeans")
      expect(problems.join("\n")).toContain(
        "expectedComplexity must be one of: constant, logarithmic",
      )
      expect(problems.join("\n")).toContain("complexityReason")
      expect(problems.join("\n")).toContain("variables must list every variable")
      expect(problems.length).toBeGreaterThanOrEqual(5)
    }
  })
  it("validates shape: package, workload, tiers, end-to-end, functions", () => {
    const getMessages = (suite: unknown): string => {
      try {
        defineSuite(suite as Suite)
        return ""
      } catch (error) {
        return (error as SuiteDefinitionError).problems.join("\n")
      }
    }
    expect(getMessages({})).toContain("package.name is required.")
    expect(getMessages({})).toContain("workload.unit is required")
    expect(getMessages({})).toContain("endToEnd.purpose")
    expect(getMessages({})).toContain("functions must list at least one benchmarked function.")
    expect(getMessages(getValidSuite({ tiers: [1, 2] }))).toContain(
      "tiers: tiers must list at least 4 sizes",
    )
    const noRun = getValidSuite()
    ;(noRun.endToEnd.baseline as { run?: unknown }).run = undefined
    expect(getMessages(noRun)).toContain(
      "endToEnd.baseline.run must be a function (or give call and createInput).",
    )
    const dup = getValidSuite()
    dup.functions.push({ ...dup.functions[0]! })
    expect(getMessages(dup)).toContain("sum).id is duplicated.")
    const badId = getValidSuite()
    badId.functions[0] = { ...badId.functions[0]!, id: "Not Kebab" }
    expect(getMessages(badId)).toContain(".id must be kebab-case")
    const badSetup = getValidSuite()
    ;(badSetup.functions[0] as { setup?: unknown }).setup = 5
    expect(getMessages(badSetup)).toContain(".setup must be a function.")
    const noRunFn = getValidSuite()
    ;(noRunFn.functions[0] as { run?: unknown }).run = undefined
    expect(getMessages(noRunFn)).toContain(
      ".run must be a function (or give call and createInput).",
    )
  })
  it("validates variables, variants, notCovered and inEndToEnd", () => {
    const getMessages = (mutate: (fn: Suite["functions"][number]) => void): string => {
      const suite = getValidSuite()
      mutate(suite.functions[0]!)
      try {
        defineSuite(suite)
        return ""
      } catch (error) {
        return (error as SuiteDefinitionError).problems.join("\n")
      }
    }
    expect(
      getMessages((fn) => {
        fn.variables = [{ name: "", how: "later" as never, description: "short" }]
      }),
    ).toContain("variables[0].name is required.")
    expect(
      getMessages((fn) => {
        fn.variables = [{ name: "x", how: "fixed", description: "A fixed variable." }]
      }),
    ).toContain('variables[0].value is required for a "fixed" variable')
    expect(
      getMessages((fn) => {
        fn.variables = [{ name: "x", how: "fixed", value: 1, description: "A fixed variable." }]
      }),
    ).toBe("")
    expect(
      getMessages((fn) => {
        fn.variants = [{ name: "Bad Name", description: "x" }]
      }),
    ).toContain("variants[0].name must be kebab-case.")
    expect(
      getMessages((fn) => {
        fn.variants = [{ name: "ok", description: "A real description." }]
      }),
    ).toBe("")
    expect(
      getMessages((fn) => {
        fn.notCovered = [{ name: "", reason: "short" }]
      }),
    ).toContain("notCovered[0] needs a name and a reason")
    expect(
      getMessages((fn) => {
        fn.notCovered = [{ name: "x", reason: "A genuine reason here." }]
      }),
    ).toBe("")
    expect(
      getMessages((fn) => {
        fn.inEndToEnd = { callsPerOperation: "many" as never, description: "A real description." }
      }),
    ).toContain("callsPerOperation must be a number or a function of n.")
    expect(
      getMessages((fn) => {
        fn.inEndToEnd = { callsPerOperation: (n) => n, description: "A real description." }
      }),
    ).toBe("")
    expect(
      getMessages((fn) => {
        fn.inEndToEnd = { callsPerOperation: 1, description: "x" }
      }),
    ).toContain("inEndToEnd.description")
  })
  it("exposes the notation for every class", () => {
    expect(COMPLEXITY_NOTATION.quadratic).toBe("O(n²)")
    expect(Object.keys(COMPLEXITY_NOTATION)).toHaveLength(6)
  })
})

describe("call/createInput shorthand", () => {
  const LADDER = [20, 40, 80, 160]
  const getBase = () => ({
    tiers: LADDER,
    workload: { unit: "item", description: LONG, typicalN: 80 },
  })
  const getMessages = (mutate: (fn: Suite["functions"][number]) => void): string => {
    const suite = getValidSuite(getBase())
    mutate(suite.functions[0]!)
    try {
      defineSuite(suite)
      return ""
    } catch (error) {
      return (error as SuiteDefinitionError).problems.join("\n")
    }
  }
  it("accepts an imported function plus an argument builder", () => {
    expect(
      getMessages((fn) => {
        delete fn.run
        delete fn.setup
        fn.call = (a: number, b: number) => a + b
        fn.createInput = (n) => [n, 1]
      }),
    ).toBe("")
  })
  it("rejects a non-function call, a missing createInput, and mixing both forms", () => {
    expect(
      getMessages((fn) => {
        fn.call = 5 as never
        fn.createInput = (n) => [n]
      }),
    ).toContain(".call must be the function to benchmark.")
    expect(
      getMessages((fn) => {
        delete fn.run
        fn.call = () => 1
      }),
    ).toContain(".createInput must be a function of n returning the argument list for call.")
    expect(
      getMessages((fn) => {
        fn.call = () => 1
        fn.createInput = (n) => [n]
      }),
    ).toContain("must use either call/createInput or setup/run, not both.")
  })
  it("invokes call with the arguments createInput builds at size n, for functions and end-to-end sides", async () => {
    const seen: unknown[][] = []
    // The call/createInput form: the valid function without its setup/run pair.
    const callForm = { ...getValidSuite().functions[0]! }
    delete callForm.run
    delete callForm.setup
    const suite = defineSuite(
      getValidSuite({
        ...getBase(),
        endToEnd: {
          ...getValidSuite().endToEnd,
          baseline: {
            description: LONG,
            call: (...args: unknown[]) => {
              seen.push(args)
            },
            createInput: (n) => [n, "base"],
          },
          withPackage: {
            description: LONG,
            call: (...args: unknown[]) => {
              seen.push(args)
            },
            createInput: (n, options) => [n, "pkg", options],
          },
        },
        functions: [
          {
            ...callForm,
            call: (...args: unknown[]) => {
              seen.push(args)
            },
            createInput: (n: number, options?: unknown) => [n, "fn", options],
            variants: [{ name: "warm", description: "A warm cache.", options: { warm: true } }],
          },
        ],
      }),
    )
    await runSuite(suite, {
      quick: false,
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    expect(seen).toContainEqual([20, "base"])
    expect(seen).toContainEqual([20, "pkg", undefined])
    expect(seen).toContainEqual([20, "fn", { warm: true }])
  })
})

describe("validateResults()", () => {
  it("accepts a real run and reports every departure from the documented shape", async () => {
    const suite = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
      }),
    )
    const results = await runSuite(suite, {
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    expect(validateResults(results)).toEqual([])
    expect(validateResults(null)).toEqual(["results must be an object. Add the object."])
    const broken = JSON.parse(JSON.stringify(results))
    broken.metadata.schemaVersion = 2
    delete broken.metadata.package
    delete broken.metadata.environment
    broken.metadata.tiers = []
    broken.results["fn:sum"].area = "other"
    broken.results["fn:sum"].tiers.n20.id = 5
    broken.results["fn:sum"].tiers.n20.durationMs.medianMs = "x"
    broken.results["fn:sum"].tiers.n20.cpuMs = null
    broken.results["fn:sum"].tiers.n20.heapDeltaBytes = "y"
    broken.results["fn:sum"].tiers.n40.status = "weird"
    broken.results["fn:sum"].tiers.n80.status = "failed"
    broken.results["fn:sum"].tiers.bad = {
      id: "x",
      status: "failed",
      inputs: {},
      error: { message: "m" },
    }
    broken.results["end-to-end:baseline"].tiers = 3
    delete broken.analysis.complexity
    delete broken.analysis.endToEnd
    delete broken.analysis.contribution
    delete broken.analysis.cost
    const text = validateResults(broken).join("\n")
    for (const expected of [
      "metadata.schemaVersion must be 4",
      "metadata.package.name must be a string",
      "metadata.tiers must list",
      "metadata.environment must be an object",
      '.area must be "end-to-end" or "function"',
      "tiers.n20.id must be a string",
      "durationMs.medianMs must be a finite number",
      "tiers.n20.cpuMs must be a duration-statistics object",
      "tiers.n20.heapDeltaBytes must be a number",
      'tiers.n40.status must be "completed" or "failed"',
      "tiers.n80.error.message must be a string",
      'tier names look like "n640"',
      "tiers must be an object",
      "analysis.complexity must be an object",
      "analysis.endToEnd must be an array",
      "analysis.contribution must be an array",
      "analysis.cost must be an object",
    ]) {
      expect(text).toContain(expected)
    }
    expect(validateResults({ metadata: 1, results: 1, analysis: 1 })).toEqual([
      "metadata must be an object. Add the object.",
      "results must map each group to its tiers. Add the groups map.",
      "analysis must be an object. Add the object.",
    ])
  })
  it("tolerates derived entries without CPU or heap data", async () => {
    const suite = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
      }),
    )
    const results = await runSuite(suite, {
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    results.results["end-to-end:overhead"] = {
      area: "end-to-end",
      derived: true,
      tiers: {
        n20: {
          id: "o",
          status: "completed",
          derived: true,
          inputs: { item: 20 },
          durationMs: results.results["fn:sum"].tiers.n20.durationMs,
        },
      },
    }
    expect(validateResults(results)).toEqual([])
  })
})

describe("per-variant expectations", () => {
  const LADDER = [20, 40, 80, 160]
  const getBase = () => ({
    tiers: LADDER,
    workload: { unit: "item", description: LONG, typicalN: 80 },
  })
  const wrapWithVariants = () =>
    getValidSuite({
      ...getBase(),
      functions: [
        {
          ...getValidSuite().functions[0]!,
          variants: [
            { name: "all", description: "Everything is processed." },
            {
              name: "scoped",
              description: "Only one item is processed.",
              expectedComplexity: "constant",
              complexityReason:
                "Scoping selects a single item, so the input size no longer matters.",
            },
          ],
        },
      ],
    })
  it("uses a variant's own expectation, falling back to the function's", () => {
    const fn = wrapWithVariants().functions[0]!
    expect(getExpectation(fn, fn.variants![0])).toEqual({
      expectedComplexity: "linear",
      complexityReason: LONG,
    })
    expect(getExpectation(fn, fn.variants![1])).toMatchObject({ expectedComplexity: "constant" })
    expect(getExpectation(fn, undefined).expectedComplexity).toBe("linear")
  })
  it("uses a swept variable's own expectation over the variant's and the function's", () => {
    const fn = {
      ...wrapWithVariants().functions[0]!,
      sweeps: [
        { variable: "width", expectedComplexity: "quadratic", complexityReason: "wide is slow" },
      ],
    }
    expect(getExpectation(fn, fn.variants![1], "width")).toEqual({
      expectedComplexity: "quadratic",
      complexityReason: "wide is slow",
    })
    expect(getExpectation(fn, fn.variants![1], "other").expectedComplexity).toBe("constant")
    expect(
      getExpectation({ ...fn, sweeps: undefined }, undefined, "width").expectedComplexity,
    ).toBe("linear")
  })
  it("names and parses the group of a function, a variant and a swept variable", () => {
    expect(formatGroupName("sum")).toBe("fn:sum")
    expect(formatGroupName("sum", "cold")).toBe("fn:sum@cold")
    expect(formatGroupName("sum", undefined, "width")).toBe("fn:sum#width")
    expect(formatGroupName("sum", "cold", "width")).toBe("fn:sum@cold#width")
    expect(parseGroup("fn:sum")).toStrictEqual({ id: "sum" })
    expect(parseGroup("fn:sum@cold")).toStrictEqual({ id: "sum", variant: "cold" })
    expect(parseGroup("fn:sum#width")).toStrictEqual({ id: "sum", variable: "width" })
    expect(parseGroup("fn:sum#")).toBeUndefined()
    expect(parseGroup("fn:sum@")).toBeUndefined()
    expect(parseGroup("fn:sum@cold#width")).toStrictEqual({
      id: "sum",
      variant: "cold",
      variable: "width",
    })
    expect(parseGroup("end-to-end:baseline")).toBeUndefined()
    expect(parseGroup("xfn:sum")).toBeUndefined()
    expect(parseGroup("fn:")).toBeUndefined()
  })
  it("validates a variant's expectation and reason", () => {
    type Variant = NonNullable<Suite["functions"][number]["variants"]>[number]
    const getMessages = (mutate: (v: Variant) => void): string => {
      const suite = wrapWithVariants()
      const variant = suite.functions[0]?.variants?.[1]
      expect(variant).toBeDefined()
      if (variant !== undefined) mutate(variant)
      try {
        defineSuite(suite)
        return ""
      } catch (error) {
        return (error as SuiteDefinitionError).problems.join("\n")
      }
    }
    expect(getMessages(() => undefined)).toBe("")
    expect(
      getMessages((v) => {
        // @ts-expect-error: a suite file is JavaScript; an expectation that is not a complexity class is what this refuses
        v.expectedComplexity = "fast"
      }),
    ).toContain("variants[1].expectedComplexity must be one of")
    expect(
      getMessages((v) => {
        v.complexityReason = ""
      }),
    ).toContain("variants[1].complexityReason (why this variant differs)")
  })
  it("compares each variant with its own expectation in the analysis and the report", async () => {
    const suite = defineSuite(wrapWithVariants())
    const group = (fn: (n: number) => number) => ({
      area: "function",
      tiers: Object.fromEntries(LADDER.map((n) => [formatTierName(n), getEntry(n, fn(n))])),
    })
    const results = { "fn:sum@all": group((n) => n * 0.1), "fn:sum@scoped": group(() => 1) }
    const analysis = analyze({ suite, results, tiers: LADDER })
    expect(analysis.complexity["fn:sum@all"]).toMatchObject({
      expected: "linear",
      agreement: "matches",
    })
    expect(analysis.complexity["fn:sum@scoped"]).toMatchObject({
      expected: "constant",
      agreement: "matches",
    })
    const text = renderReport({ ...getFakeResultsShell(suite), results, analysis }, suite)
    expect(text).toContain("**Expected for this variant: O(1).** Scoping selects a single item")
  })
})

describe("judgeAgreement()", () => {
  it("compares measured with documented class", () => {
    expect(judgeAgreement(null, "linear")).toBe("unknown")
    expect(judgeAgreement("linear", "linear")).toBe("matches")
    expect(judgeAgreement("linearithmic", "linear")).toBe("close")
    expect(judgeAgreement("logarithmic", "constant")).toBe("close")
    expect(judgeAgreement("quadratic", "linear")).toBe("differs")
    expect(judgeAgreement("constant", "quadratic")).toBe("differs")
  })
})

function getEntry(n: number, medianMs: number, extra: Record<string, unknown> = {}) {
  return {
    id: `x@n${String(n)}`,
    status: "completed",
    inputs: { item: n },
    durationMs: {
      medianMs,
      p95Ms: medianMs * 1.2,
      minMs: medianMs,
      maxMs: medianMs,
      stdDevMs: 0,
      iterations: 5,
      warmupIterations: 1,
    },
    cpuMs: { medianMs: medianMs / 2 },
    heapDeltaBytes: n * 10,
    opsPerSecond: 1000 / medianMs,
    ...extra,
  }
}

describe("analyze()", () => {
  const tiers = [20, 40, 80, 160]
  const suite = defineSuite(
    getValidSuite({ tiers, workload: { unit: "item", description: LONG, typicalN: 80 } }),
  )
  const group = (area: string, fn: (n: number) => number, extra: Record<string, unknown> = {}) => ({
    area,
    tiers: Object.fromEntries(tiers.map((n) => [formatTierName(n), getEntry(n, fn(n), extra)])),
  })
  const results = {
    "end-to-end:baseline": group("end-to-end", () => 1),
    "end-to-end:with-package": group("end-to-end", (n) => 1 + n * 0.1),
    "fn:sum": group("function", (n) => n * 0.1),
  }

  it("classifies every group and compares documented groups with their expectation", () => {
    const { complexity } = analyze({ suite, results, tiers })
    expect(complexity["fn:sum"]).toMatchObject({
      class: "linear",
      notation: "O(n)",
      expected: "linear",
      expectedNotation: "O(n)",
      agreement: "matches",
    })
    expect(complexity["end-to-end:baseline"]).toMatchObject({ class: "constant" })
    expect(complexity["end-to-end:baseline"]).not.toHaveProperty("expected")
  })
  it("derives end-to-end overhead, percent, CPU, heap and cost per size", () => {
    const { endToEnd } = analyze({ suite, results, tiers })
    expect(endToEnd.map((r: { n: number }) => r.n)).toEqual(tiers)
    const at80 = endToEnd[2]
    expect(at80.baselineMs).toBe(1)
    expect(at80.withPackageMs).toBeCloseTo(9, 10)
    expect(at80.overheadMs).toBeCloseTo(8, 10)
    expect(at80.overheadPercent).toBeCloseTo(800, 8)
    expect(at80.overheadCpuMs).toBeCloseTo(4, 10)
    expect(at80.overheadHeapBytes).toBe(0)
    expect(at80.cost.opsPerSecondPerCore).toBeCloseTo(125, 8)
  })
  it("clamps negative overhead to zero and reports null percent for a zero baseline", () => {
    const noisy = {
      "end-to-end:baseline": group("end-to-end", () => 0),
      "end-to-end:with-package": group("end-to-end", () => 0),
    }
    const { endToEnd } = analyze({ suite, results: noisy, tiers })
    expect(endToEnd[0].overheadMs).toBe(0)
    expect(endToEnd[0].overheadPercent).toBeNull()
    const faster = analyze({
      suite,
      results: { ...results, "end-to-end:with-package": group("end-to-end", () => 0.5) },
      tiers,
    })
    expect(faster.endToEnd[0].overheadMs).toBe(0)
  })
  it("skips sizes where either side failed", () => {
    const failed = {
      ...results,
      "end-to-end:baseline": {
        area: "end-to-end",
        tiers: {
          ...results["end-to-end:baseline"].tiers,
          n20: { id: "x", status: "failed", inputs: { item: 20 } },
        },
      },
    }
    expect(
      analyze({ suite, results: failed, tiers }).endToEnd.map((r: { n: number }) => r.n),
    ).toEqual([40, 80, 160])
  })
  it("attributes overhead to functions using calls per operation", () => {
    const { contribution } = analyze({ suite, results, tiers })
    expect(contribution).toHaveLength(1)
    const row = contribution[0].rows[2]
    expect(row.calls).toBe(1)
    expect(row.estimatedMs).toBeCloseTo(8, 10)
    expect(row.exclusiveMs).toBeCloseTo(8, 10)
    expect(row).not.toHaveProperty("shareOfOverhead")
    expect(row.shareOfTotal).toBeCloseTo(8 / 9, 10)
  })
  it("supports a function-of-n call count, a named variant, and zero overhead", () => {
    const withVariant = defineSuite(
      getValidSuite({
        tiers,
        workload: { unit: "item", description: LONG, typicalN: 80 },
        functions: [
          {
            ...getValidSuite().functions[0]!,
            variants: [
              { name: "cold", description: "A cold cache." },
              { name: "warm", description: "A warm cache." },
            ],
            inEndToEnd: {
              callsPerOperation: (n) => n,
              description: "Once per item.",
              variant: "warm",
            },
          },
        ],
      }),
    )
    const variantResults = {
      ...results,
      "fn:sum@cold": group("function", () => 100),
      "fn:sum@warm": group("function", () => 0.01),
    }
    const { contribution } = analyze({ suite: withVariant, results: variantResults, tiers })
    expect(contribution[0].group).toBe("fn:sum@warm")
    expect(contribution[0].rows[1].calls).toBe(40)
    expect(contribution[0].rows[1].estimatedMs).toBeCloseTo(0.4, 10)
    const flat = analyze({
      suite: withVariant,
      results: { ...variantResults, "end-to-end:with-package": group("end-to-end", () => 1) },
      tiers,
    })
    // Shares are against the whole operation, so a zero-overhead run still attributes sensibly.
    expect(flat.contribution[0].rows[0].shareOfTotal).toBeCloseTo(
      flat.contribution[0].rows[0].exclusiveMs / 1,
      10,
    )
  })
  it("subtracts the time of a function it includes, so nested calls are counted once", () => {
    const base = getValidSuite({
      tiers,
      workload: { unit: "item", description: LONG, typicalN: 80 },
    })
    const outer = {
      ...base.functions[0]!,
      inEndToEnd: {
        callsPerOperation: 1,
        description: "Calls inner once.",
        includes: ["inner"],
      },
    }
    const inner = {
      ...base.functions[0]!,
      id: "inner",
      name: "inner",
      inEndToEnd: { callsPerOperation: 2, description: "Called by outer, twice." },
    }
    const nested = defineSuite({ ...base, functions: [outer, inner] })
    const nestedResults = {
      ...results,
      "fn:sum": group("function", () => 10),
      "fn:inner": group("function", () => 1),
    }
    const { contribution } = analyze({ suite: nested, results: nestedResults, tiers })
    const [first, second] = contribution
    expect(first!.rows[0].estimatedMs).toBe(10)
    expect(first!.rows[0].exclusiveMs).toBe(8)
    expect(second!.rows[0].exclusiveMs).toBe(2)
    // never negative, even when the nested time exceeds the outer's own measurement
    const tiny = analyze({
      suite: nested,
      results: { ...nestedResults, "fn:sum": group("function", () => 0.5) },
      tiers,
    })
    expect(tiny.contribution[0]!.rows[0].exclusiveMs).toBe(0)
  })
  it("rejects an includes list that names itself, an unknown function, or is not a list", () => {
    const base = getValidSuite({
      tiers,
      workload: { unit: "item", description: LONG, typicalN: 80 },
    })
    const getProblems = (includes: unknown) => {
      try {
        defineSuite({
          ...base,
          functions: [
            {
              ...base.functions[0]!,
              inEndToEnd: {
                callsPerOperation: 1,
                description: "A real description.",
                includes: includes as string[] | undefined,
              },
            },
          ],
        })
        return []
      } catch (error) {
        return (error as { problems: string[] }).problems
      }
    }
    expect(getProblems(["sum"])).toContain(
      "functions[0] (sum).inEndToEnd.includes cannot list itself. Remove its own id from the list.",
    )
    expect(getProblems(["ghost"])).toContain(
      'functions[0] (sum).inEndToEnd.includes names "ghost", which is not a function in this suite. Fix the id or add that function.',
    )
    expect(getProblems("sum")).toContain(
      "functions[0] (sum).inEndToEnd.includes must be a list of function ids. Set it to a list of ids.",
    )
    expect(getProblems([3])).toContain(
      "functions[0] (sum).inEndToEnd.includes must be a list of function ids. Set it to a list of ids.",
    )
    expect(getProblems(undefined)).toEqual([])
  })
  it("ignores functions without inEndToEnd and sizes a variant lacks", () => {
    const plain = getValidSuite({ tiers })
    delete (plain.functions[0] as { inEndToEnd?: unknown }).inEndToEnd
    const none = analyze({
      suite: defineSuite({ ...plain, workload: { unit: "item", description: LONG, typicalN: 80 } }),
      results,
      tiers,
    })
    expect(none.contribution).toEqual([])
    const partial = analyze({
      suite,
      results: { ...results, "fn:sum": { area: "function", tiers: { n20: getEntry(20, 2) } } },
      tiers,
    })
    expect(partial.contribution[0].rows).toHaveLength(1)
  })
  it("picks the measured size nearest the typical one, and the last as largest", () => {
    const { cost } = analyze({
      suite: defineSuite(
        getValidSuite({ tiers, workload: { unit: "item", description: LONG, typicalN: 160 } }),
      ),
      results,
      tiers: [20, 40],
    })
    expect(cost.typicalN).toBe(40)
    const none = analyze({ suite, results: {}, tiers })
    expect(none.cost.typical).toBeUndefined()
    expect(none.cost.typicalN).toBe(80)
  })
})

describe("runSuite() and renderReport()", () => {
  const smallSuite = defineSuite(
    getValidSuite({
      tiers: [20, 40, 80, 160],
      workload: { unit: "item", description: LONG, typicalN: 80 },
    }),
  )
  const fixed = [new Date("2026-01-01T00:00:00.000Z"), new Date("2026-01-01T00:00:05.000Z")]
  const run = (options = {}) => {
    let call = 0
    return runSuite(smallSuite, {
      sampling: {
        warmupIterations: 0,
        minIterations: 2,
        maxIterations: 2,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      now: () => fixed[Math.min(call++, 1)] as Date,
      root: process.cwd(),
      ...options,
    })
  }

  it("measures every group at every tier and records metadata", async () => {
    const results = await run()
    expect(Object.keys(results.results)).toEqual(
      ["end-to-end:baseline", "end-to-end:with-package", "fn:sum", "end-to-end:overhead"].filter(
        (key) => key in results.results,
      ),
    )
    expect(results.results["fn:sum"].tiers.n80).toMatchObject({
      status: "completed",
      inputs: { item: 80 },
    })
    expect(results.results["fn:sum"].tiers.n80.durationMs.iterations).toBe(2)
    expect(results.metadata).toMatchObject({
      schemaVersion: 4,
      package: { name: "demo" },
      tiers: [20, 40, 80, 160],
      timing: {
        startedAtUtc: "2026-01-01T00:00:00.000Z",
        finishedAtUtc: "2026-01-01T00:00:05.000Z",
        totalSuiteDurationMs: 5000,
      },
      versions: { demo: "1.2.3" },
    })
    expect(results.metadata.costRates).toEqual(DEFAULT_RATES)
    expect(results.analysis.complexity["fn:sum"].expected).toBe("linear")
  })
  it("uses the quick ladder and short sampling for --quick, and honours --only", async () => {
    const quick = await runSuite(smallSuite, { quick: true, only: ["sum"], root: process.cwd() })
    expect(quick.metadata.tiers).toEqual([20, 40, 80, 160, 320])
    expect(Object.keys(quick.results)).toEqual(["fn:sum"])
    expect(quick.analysis.endToEnd).toEqual([])
  })
  it("emits the overhead as its own derived group only where it is positive", async () => {
    const results = await run()
    const overhead = results.results["end-to-end:overhead"]
    if (overhead) {
      expect(overhead.derived).toBe(true)
      for (const entry of Object.values(overhead.tiers) as {
        derived: boolean
        durationMs: { medianMs: number }
      }[]) {
        expect(entry.derived).toBe(true)
        expect(entry.durationMs.medianMs).toBeGreaterThan(0)
      }
    }
  })
  it("records a failing function as a failed tier instead of aborting", async () => {
    const failing = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
        functions: [
          {
            ...getValidSuite().functions[0]!,
            run: () => {
              throw new TypeError("boom")
            },
          },
        ],
      }),
    )
    const results = await runSuite(failing, {
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      only: ["sum"],
      root: process.cwd(),
    })
    expect(results.results["fn:sum"].tiers.n20).toEqual({
      id: "fn:sum@n20",
      status: "failed",
      inputs: { item: 20 },
      error: { name: "TypeError", message: "boom" },
    })
  })
  it("builds fresh state per sample and tears it down", async () => {
    const events: string[] = []
    const fresh = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
        functions: [
          {
            ...getValidSuite().functions[0]!,
            fresh: true,
            setup: (n) => {
              events.push("setup")
              return n
            },
            run: () => {
              events.push("run")
            },
            teardown: () => {
              events.push("teardown")
            },
          },
        ],
      }),
    )
    await runSuite(fresh, {
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      only: ["sum"],
      root: process.cwd(),
    })
    expect(events.slice(0, 3)).toEqual(["setup", "run", "teardown"])
  })
  it("reports the options' bundle files and cost rates", async () => {
    const results = await run({
      rates: { vCpuHourUsd: 1 },
      bundleFiles: ["package.json", "missing.js"],
    })
    expect(results.metadata.costRates.vCpuHourUsd).toBe(1)
    expect(results.metadata.bundleSizes["package.json"].gzipBytes).toBeGreaterThan(0)
    expect(results.metadata.bundleSizes["missing.js"]).toEqual({ bytes: null, gzipBytes: null })
  })

  it("says no overhead was measured when the package's median is at or below the baseline's", async () => {
    const results = await run()
    const { typical, largest } = results.analysis.cost
    typical.baselineMs = 2
    typical.withPackageMs = 1
    largest.baselineMs = 1
    largest.withPackageMs = 2
    largest.cost.opsPerSecondPerCore = 1000
    const report = renderReport(results, smallSuite)
    expect(report).toContain(
      "adds **no overhead this run could measure**. Its median was at or below the baseline's",
    )
    expect(report).toMatch(
      /Single-core throughput ceiling of the overhead alone \| not measurable \(no overhead measured\) \| 1,000 ops\/s \|/,
    )
    // Equal medians are not a measured overhead either.
    typical.withPackageMs = 2
    expect(renderReport(results, smallSuite)).toContain(
      "adds **no overhead this run could measure**",
    )
    largest.withPackageMs = 1
    expect(renderReport(results, smallSuite)).toMatch(
      /Single-core throughput ceiling of the overhead alone \| not measurable \(no overhead measured\) \| not measurable/,
    )
  })

  it("renders a cost-first report with every documented section", async () => {
    const results = await run()
    const report = renderReport(results, smallSuite)
    for (const heading of [
      "# demo: performance and cost report",
      "## What adopting this package costs",
      "## 1. End-to-end: the package's total impact",
      "## 2. Function by function",
      "### sum",
      "## 3. What makes up one end-to-end operation",
      "## Cost model",
      "## Environment and method",
    ]) {
      expect(report).toContain(heading)
    }
    expect(report.indexOf("What adopting this package costs")).toBeLessThan(
      report.indexOf("## 1. End-to-end"),
    )
    expect(report).toContain("**Why we benchmark it.**")
    expect(report).toContain("**What poor performance would mean.**")
    expect(report).toContain("**Expected growth: O(n).**")
    expect(report).toContain("READING-BENCHMARKS.md")
    expect(report).toContain("Do not compare these numbers")
  })
  it("links the reading guide next to the report by default, or under docsPath", async () => {
    const results = await run()
    expect(renderReport(results, smallSuite)).toContain("](READING-BENCHMARKS.md)")
    expect(renderReport(results, smallSuite, { docsPath: ".." })).toContain(
      "](../READING-BENCHMARKS.md)",
    )
    expect(renderReport(results, smallSuite, { docsPath: ".." })).not.toContain(
      "](READING-BENCHMARKS.md)",
    )
  })
  it("explains gaps instead of crashing: no end-to-end data, no attribution, failures", async () => {
    const onlyFn = await runSuite(smallSuite, {
      only: ["sum"],
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    const report = renderReport(onlyFn, smallSuite)
    expect(report).toContain("produced no complete result at the typical workload size")
    const failing = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
        functions: [
          {
            ...getValidSuite().functions[0]!,
            inEndToEnd: undefined,
            run: () => {
              throw new Error(
                "bad | worse \\| still\n    at run (/home/runner/work/pkg/suite.mjs:1:1)",
              )
            },
            notCovered: [{ name: "threads", reason: "Single threaded by design." }],
            variants: [{ name: "cold", description: "A cold cache." }],
          },
        ],
      }),
    )
    const failedRun = await runSuite(failing, {
      only: ["sum"],
      sampling: {
        warmupIterations: 0,
        minIterations: 1,
        maxIterations: 1,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    const failedReport = renderReport(failedRun, failing)
    expect(failedReport).toContain("## Failed measurements")
    // The message's own backslash is escaped too, so its pipe stays escaped instead of ending the cell.
    expect(failedReport).toContain("❌ bad \\| worse \\\\\\| still |")
    expect(failedReport).toMatch(/: Error: bad \| worse \\\| still\n/)
    expect(failedReport).not.toContain("/home/runner/work")
    expect(failedReport).toContain("**Deliberately not covered**")
    expect(failedReport).toContain("#### Variant cold\n")
    expect(failedReport).toContain("not enough data")
    const noCalls = defineSuite(
      getValidSuite({
        tiers: [20, 40, 80, 160],
        workload: { unit: "item", description: LONG, typicalN: 80 },
        functions: [{ ...getValidSuite().functions[0]!, inEndToEnd: undefined }],
      }),
    )
    const noAttribution = renderReport(
      await runSuite(noCalls, {
        sampling: {
          warmupIterations: 0,
          minIterations: 1,
          maxIterations: 1,
          targetDurationMs: 0,
          minSampleMs: 0,
        },
        root: process.cwd(),
      }),
      noCalls,
    )
    expect(noAttribution).toContain("No function declared how it is used in the end-to-end run")
  })
})

describe("per-function ladders and sampling", () => {
  const LADDER = [20, 40, 80, 160]
  const getBase = () => ({
    tiers: LADDER,
    workload: { unit: "item", description: LONG, typicalN: 80 },
  })
  it("accepts a shorter ladder only with a reason, and validates it", () => {
    const getMessages = (mutate: (fn: Suite["functions"][number]) => void): string => {
      const suite = getValidSuite(getBase())
      mutate(suite.functions[0]!)
      try {
        defineSuite(suite)
        return ""
      } catch (error) {
        return (error as SuiteDefinitionError).problems.join("\n")
      }
    }
    expect(
      getMessages((fn) => {
        fn.tiers = [10, 20, 40, 80]
        fn.tiersReason = "The function refuses more than one hundred attempts."
      }),
    ).toBe("")
    expect(
      getMessages((fn) => {
        fn.tiers = [10, 20, 40, 80]
      }),
    ).toContain("tiersReason")
    expect(
      getMessages((fn) => {
        fn.tiers = [10, 20, 30]
        fn.tiersReason = "The function refuses more than one hundred attempts."
      }),
    ).toContain("tiers must list at least 4 sizes")
  })
  it("measures a function on its own ladder and lets it override sampling", async () => {
    const suite = defineSuite(
      getValidSuite({
        ...getBase(),
        functions: [
          {
            ...getValidSuite().functions[0]!,
            tiers: [5, 10, 15, 20],
            tiersReason: "The function is only defined up to twenty.",
            sampling: {
              minIterations: 3,
              maxIterations: 3,
              warmupIterations: 0,
              targetDurationMs: 0,
              minSampleMs: 0,
            },
          },
        ],
      }),
    )
    const results = await runSuite(suite, { only: ["sum"], root: process.cwd() })
    expect(Object.keys(results.results["fn:sum"].tiers)).toEqual(["n5", "n10", "n15", "n20"])
    expect(results.results["fn:sum"].tiers.n5.durationMs.iterations).toBe(3)
    const report = renderReport(results, suite)
    expect(report).toContain(
      "**Measured on a shorter ladder (5, 10, 15, 20).** The function is only defined up to twenty.",
    )
  })
  it("applies sampling overrides to the end-to-end sides too", async () => {
    const suite = defineSuite(
      getValidSuite({
        ...getBase(),
        endToEnd: {
          ...getValidSuite().endToEnd,
          baseline: {
            ...getValidSuite().endToEnd.baseline,
            sampling: {
              minIterations: 2,
              maxIterations: 2,
              warmupIterations: 0,
              targetDurationMs: 0,
              minSampleMs: 0,
            },
          },
        },
      }),
    )
    const results = await runSuite(suite, {
      only: ["end-to-end"],
      sampling: {
        minIterations: 4,
        maxIterations: 4,
        warmupIterations: 0,
        targetDurationMs: 0,
        minSampleMs: 0,
      },
      root: process.cwd(),
    })
    // The two sides are sampled as interleaved pairs, so a side's override sets the pair count for both.
    expect(results.results["end-to-end:baseline"].tiers.n20.durationMs.iterations).toBe(2)
    expect(results.results["end-to-end:with-package"].tiers.n20.durationMs.iterations).toBe(2)
  })
  it("falls back to the nearest measured size for the typical workload when there is no end-to-end data", () => {
    const suite = defineSuite(
      getValidSuite({ ...getBase(), workload: { unit: "item", description: LONG, typicalN: 160 } }),
    )
    expect(analyze({ suite, results: {}, tiers: [20, 40] }).cost.typicalN).toBe(40)
  })
})

function getFakeResultsShell(suite: Suite) {
  return {
    metadata: {
      package: { name: "demo" },
      workload: suite.workload,
      tiers: [20, 40, 80, 160],
      bundleSizes: {},
      costRates: DEFAULT_RATES,
      timing: { startedAtUtc: "a", finishedAtUtc: "b", totalSuiteDurationMs: 1 },
      environment: {
        cpuModel: null,
        logicalCores: 1,
        physicalCores: null,
        totalMemoryMb: 1,
        platform: "x",
        processArch: "y",
        nodeVersion: "v",
        runner: "local",
      },
      git: { gitCommit: null, gitBranch: null, gitDirty: false },
      generatedBy: "t",
    },
  }
}

describe("report presentation", () => {
  const getFakeResults = (baselineMs: number, withMs: number, cpuWithMs: number) => {
    const tiers = [20, 40, 80, 160]
    const suite = defineSuite(
      getValidSuite({ tiers, workload: { unit: "item", description: LONG, typicalN: 80 } }),
    )
    const group = (area: string, ms: number, cpu: number) => ({
      area,
      tiers: Object.fromEntries(
        tiers.map((n) => [formatTierName(n), getEntry(n, ms, { cpuMs: { medianMs: cpu } })]),
      ),
    })
    const results = {
      "end-to-end:baseline": group("end-to-end", baselineMs, baselineMs),
      "end-to-end:with-package": group("end-to-end", withMs, cpuWithMs),
      "fn:sum": group("function", withMs, withMs),
    }
    const analysis = analyze({ suite, results, tiers })
    return {
      suite,
      results: {
        metadata: {
          package: { name: "demo" },
          workload: suite.workload,
          tiers,
          bundleSizes: {},
          costRates: DEFAULT_RATES,
          timing: { startedAtUtc: "a", finishedAtUtc: "b", totalSuiteDurationMs: 1 },
          environment: {
            cpuModel: null,
            logicalCores: 1,
            physicalCores: null,
            totalMemoryMb: 1,
            platform: "x",
            processArch: "y",
            nodeVersion: "v",
            runner: "local",
          },
          git: { gitCommit: null, gitBranch: null, gitDirty: false },
          generatedBy: "t",
        },
        results,
        analysis,
      },
    }
  }
  it("shows an enormous relative overhead as a multiple of the baseline, and a modest one as a percent", () => {
    const huge = getFakeResults(0.0001, 0.2, 0.2)
    expect(renderReport(huge.results, huge.suite)).toMatch(/\*\*[\d,]+× the baseline\*\*/)
    const modest = getFakeResults(1, 1.5, 1.5)
    const text = renderReport(modest.results, modest.suite)
    expect(text).toContain("**50% of the baseline**")
    expect(text).not.toContain("× baseline")
    const tiny = getFakeResults(10, 10.5, 10.5)
    expect(renderReport(tiny.results, tiny.suite)).toContain("5.0%")
  })
  it("shows a function's nearest measured size, labelled, and calls out functions that differ from their documentation", async () => {
    const tiers = [20, 40, 80, 160]
    const suite = defineSuite(
      getValidSuite({ tiers, workload: { unit: "item", description: LONG, typicalN: 160 } }),
    )
    const group = (area: string, fn: (n: number) => number) => ({
      area,
      tiers: Object.fromEntries([20, 40].map((n) => [formatTierName(n), getEntry(n, fn(n))])),
    })
    const quadratic = group("function", (n) => n * n)
    const results = {
      "end-to-end:baseline": group("end-to-end", () => 1),
      "end-to-end:with-package": group("end-to-end", () => 2),
      "fn:sum": quadratic,
    }
    const analysis = analyze({ suite, results, tiers })
    const text = renderReport({ ...getFakeResults(1, 2, 2).results, results, analysis }, suite)
    expect(text).toContain("(at 40)")
    expect(text).toContain("> **Needs attention.**")
    expect(text).toContain(
      "> - `sum` (varying item): documented O(n), measured O(n²) (exponent 2.00)",
    )
  })
  it("prints a price range smallest first even when CPU time exceeds wall time", () => {
    const { suite, results } = getFakeResults(0.001, 0.5, 5)
    const text = renderReport(results, suite)
    const row = text.split("\n").find((line) => line.startsWith("| 80 |"))!
    const cells = row.split("|").map((cell) => cell.trim())
    const [low, high] = (cells[7] as string)
      .split(" – ")
      .map((value) => Number(value.replace("$", "")))
    expect(low).toBeLessThan(high as number)
  })
})

describe("formatters", () => {
  it("formats durations across units", () => {
    expect(formatMs(Number.NaN)).toBe("n/a")
    expect(formatMs(0)).toBe("0")
    expect(formatMs(0.0005)).toBe("0.500 µs")
    expect(formatMs(12.3456)).toBe("12.3 ms")
    expect(formatMs(999.9)).toBe("1.00e+3 ms")
    expect(formatMs(2500)).toBe("2.50 s")
  })
  it("formats byte sizes, including negative heap deltas", () => {
    expect(formatBytes(Number.NaN)).toBe("n/a")
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(2048)).toBe("2.0 KiB")
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MiB")
    expect(formatBytes(-2048)).toBe("-2.0 KiB")
  })
})

describe("getLongSentence", () => {
  const words = (count: number): string => Array.from({ length: count }, () => "word").join(" ")

  it("allows MAX_SENTENCE_WORDS words in a sentence and finds the first sentence over it", () => {
    expect(MAX_SENTENCE_WORDS).toBe(25)
    expect(getLongSentence(`${words(25)}.`)).toBeUndefined()
    expect(getLongSentence(`Short. ${words(26)}. ${words(30)}.`)).toBe(`${words(26)}.`)
  })

  it("ends a sentence at . ! or ? followed by white space, and counts a code span as one word", () => {
    expect(getLongSentence(`${words(20)}! ${words(20)}? ${words(20)}.`)).toBeUndefined()
    expect(getLongSentence(`${words(24)} \`a b c d e f\`.`)).toBeUndefined()
    expect(getLongSentence(`${words(26)}.fine`)).toBe(`${words(26)}.fine`)
  })
})
