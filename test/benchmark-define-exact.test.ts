import { describe, expect, it } from "vitest"
import { SuiteDefinitionError, defineSuite } from "../scripts/benchmark/kit/index.mjs"

const LONG = "A sufficiently long and honest explanation."
const SWEPT = { name: "items", how: "swept", description: "The tier axis." }

interface Loose {
  [key: string]: unknown
}

/** A valid suite as plain data, so a test can break one piece of it. */
function getSuite(overrides: Loose = {}, fn: Loose = {}): Loose {
  return {
    package: { name: "demo" },
    workload: { unit: "item", description: "One item processed per unit of n." },
    endToEnd: {
      purpose: LONG,
      baseline: { description: LONG, setup: (n: number) => n, run: (n: number) => n },
      withPackage: { description: LONG, setup: (n: number) => n, run: (n: number) => n },
      variables: [SWEPT],
    },
    functions: [
      {
        id: "sum",
        why: LONG,
        poorPerformanceMeans: LONG,
        expectedComplexity: "linear",
        complexityReason: LONG,
        variables: [SWEPT],
        inEndToEnd: { callsPerOperation: 1, description: "Called once per operation." },
        setup: (n: number) => n,
        run: (n: number) => n,
        ...fn,
      },
    ],
    ...overrides,
  }
}

/** defineSuite on plain data. Suite files are JavaScript, so it takes what they export and checks it at run time. */
function defineLoose(value: Loose): ReturnType<typeof defineSuite> {
  // @ts-expect-error: a suite built as plain data, as a JavaScript suite file exports it
  return defineSuite(value)
}

function getProblemsOf(value: unknown): string[] {
  try {
    // @ts-expect-error: defineSuite validates whatever a suite file exports; each value here is one it must refuse
    defineSuite(value)
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteDefinitionError)
    return (error as SuiteDefinitionError).problems as string[]
  }
  return []
}

const wrapWithEndToEnd = (extra: Loose) =>
  getSuite({ endToEnd: { ...(getSuite()["endToEnd"] as Loose), ...extra } })

describe("SuiteDefinitionError", () => {
  it("lists every problem, one per line, and keeps them on the error", () => {
    const error = new SuiteDefinitionError(["first", "second"])
    expect(error.message).toBe("The benchmark suite is not valid:\n- first\n- second")
    expect(error.name).toBe("SuiteDefinitionError")
    expect(error.problems).toEqual(["first", "second"])
    expect(error).toBeInstanceOf(Error)
  })
})

describe("defineSuite() with nothing usable", () => {
  const everything = [
    "package.name is required. Add the package name.",
    "workload.description (what one unit of `n` is) must be a real explanation (at least 10 characters), not a placeholder. Write a real explanation.",
    'workload.unit is required (e.g. "record"). Add the unit.',
    "endToEnd.purpose (what the end-to-end benchmark shows and why it matters) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
    "endToEnd.baseline.description (the minimal work done WITHOUT the package) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
    "endToEnd.withPackage.description (the same work routed THROUGH the package) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
    "endToEnd.baseline.run must be a function (or give call and createInput). Set run to a function.",
    "endToEnd.withPackage.run must be a function (or give call and createInput). Set run to a function.",
    `endToEnd.variables must list every variable that could change this benchmark's cost (input size, payload shape, cache state, concurrency...), each marked "swept", "variant" or "fixed". Add the variables list.`,
    "functions must list at least one benchmarked function. Add a function.",
  ]
  for (const [label, value] of [
    ["undefined", undefined],
    ["null", null],
    ["an empty object", {}],
    ["a number", 3],
  ] as const) {
    it(`reports each requirement when given ${label}`, () => {
      expect(getProblemsOf(value)).toEqual(everything)
    })
  }
})

describe("the package and workload names", () => {
  it("must be non-empty strings", () => {
    for (const name of ["", undefined, 3, null])
      expect(getProblemsOf(getSuite({ package: { name } })), String(name)).toEqual([
        "package.name is required. Add the package name.",
      ])
    for (const unit of ["", undefined, 3, null])
      expect(
        getProblemsOf(getSuite({ workload: { unit, description: "One item processed." } })),
        String(unit),
      ).toEqual(['workload.unit is required (e.g. "record"). Add the unit.'])
    expect(getProblemsOf(getSuite({ package: { name: "x" } }))).toEqual([])
  })
})

describe("defineSuite() on a valid suite", () => {
  it("accepts it, defaulting the tiers and typical size", () => {
    const result = defineLoose(getSuite()) as {
      workload: { typicalN: number }
      tiers: unknown
    }
    expect(result.workload.typicalN).toBe(640)
    expect(getProblemsOf(getSuite())).toEqual([])
  })

  it("accepts a typical size that is a tier, and rejects one that is not, naming it", () => {
    expect(
      getProblemsOf(
        getSuite({ workload: { unit: "u", description: "One item processed.", typicalN: 640 } }),
      ),
    ).toEqual([])
    expect(
      getProblemsOf(
        getSuite({ workload: { unit: "u", description: "One item processed.", typicalN: 7 } }),
      ),
    ).toEqual(["workload.typicalN (7) must be one of the tiers. Set typicalN to one of the tiers."])
  })

  it("reports a malformed tier list under `tiers:`", () => {
    const problems = getProblemsOf(getSuite({ tiers: [10, 10] }))
    expect(problems.length).toBeGreaterThan(0)
    for (const problem of problems.filter((p) => p.startsWith("tiers:")))
      expect(problem.endsWith(".")).toBe(true)
    expect(problems.some((p) => p.startsWith("tiers: "))).toBe(true)
  })
})

describe("documentation text", () => {
  it("accepts text exactly at the minimum, rejects one short, and ignores surrounding whitespace", () => {
    const getAt = (why: unknown) => getProblemsOf(getSuite({}, { why }))
    expect(getAt("x".repeat(20))).toEqual([])
    expect(getAt("x".repeat(19))).toEqual([
      "functions[0] (sum).why (why this is benchmarked) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
    ])
    expect(getAt(`  ${"x".repeat(18)}  `)).toHaveLength(1)
    expect(getAt(20)).toHaveLength(1)
    expect(getAt(undefined)).toHaveLength(1)
  })

  it("uses a lower minimum where the message says so", () => {
    expect(
      getProblemsOf(getSuite({ workload: { unit: "u", description: "x".repeat(10) } })),
    ).toEqual([])
    expect(
      getProblemsOf(getSuite({ workload: { unit: "u", description: "x".repeat(9) } })),
    ).toHaveLength(1)
    expect(
      getProblemsOf(getSuite({ workload: { unit: "u", description: `  ${"x".repeat(8)}  ` } })),
    ).toHaveLength(1)
  })
})

describe("variables", () => {
  const getVars = (variables: unknown) => getProblemsOf(getSuite({}, { variables }))
  const name = "functions[0] (sum).variables"

  it("must be a non-empty list", () => {
    const message = `functions[0] (sum).variables must list every variable that could change this benchmark's cost (input size, payload shape, cache state, concurrency...), each marked "swept", "variant" or "fixed". Add the variables list.`
    expect(getVars(undefined)).toEqual([message])
    expect(getVars([])).toEqual([message])
    expect(getVars("items")).toEqual([message])
  })

  it("reports a null entry on every count", () => {
    expect(getVars([null])).toEqual([
      `${name}[0].name is required. Add a name.`,
      `${name}[0].description must be a real explanation (at least 10 characters), not a placeholder. Write a real explanation.`,
      `${name}[0].how must be "swept" (the tier axis), "variant" (a measured variant) or "fixed" (held constant on purpose). Set how to one of them.`,
    ])
  })

  it("needs a non-blank string name, a description and a known kind", () => {
    expect(getVars([{ ...SWEPT, name: "" }])).toEqual([`${name}[0].name is required. Add a name.`])
    expect(getVars([{ ...SWEPT, name: "   " }])).toEqual([
      `${name}[0].name is required. Add a name.`,
    ])
    expect(getVars([{ ...SWEPT, name: 4 }])).toEqual([`${name}[0].name is required. Add a name.`])
    expect(getVars([{ ...SWEPT, description: "x".repeat(9) }])).toHaveLength(1)
    expect(getVars([{ ...SWEPT, description: "x".repeat(10) }])).toEqual([])
    for (const how of ["swept", "variant"]) expect(getVars([{ ...SWEPT, how }])).toEqual([])
    expect(getVars([{ ...SWEPT, how: "other" }])).toHaveLength(1)
    expect(getVars([{ ...SWEPT, how: undefined }])).toHaveLength(1)
  })

  it("needs a value for a fixed variable, whatever falsy value it holds", () => {
    const fixed = { name: "cache", how: "fixed", description: "Held warm on purpose." }
    expect(getVars([fixed])).toEqual([
      `${name}[0].value is required for a "fixed" variable; say what it was held at. Add the value.`,
    ])
    for (const value of [0, "", false, null])
      expect(getVars([{ ...fixed, value }]), String(value)).toEqual([])
    expect(getVars([{ ...SWEPT, value: undefined }])).toEqual([])
  })
})

describe("runnables", () => {
  const run = (fn: Loose) => getProblemsOf(getSuite({}, fn))
  const at = "functions[0] (sum)"

  it("accepts call/createInput, and setup/run, alone", () => {
    expect(run({ call: () => 1, createInput: () => [], setup: undefined, run: undefined })).toEqual(
      [],
    )
    expect(run({})).toEqual([])
    expect(run({ setup: undefined })).toEqual([])
  })

  it("requires a function to run, and a function setup when given", () => {
    expect(run({ run: undefined })).toEqual([
      `${at}.run must be a function (or give call and createInput). Set run to a function.`,
    ])
    expect(run({ run: "x" })).toEqual([
      `${at}.run must be a function (or give call and createInput). Set run to a function.`,
    ])
    expect(run({ setup: "x" })).toEqual([
      `${at}.setup must be a function. Set setup to a function or remove it.`,
    ])
  })

  it("requires call to be a function and createInput a function of n", () => {
    expect(run({ call: "x", createInput: () => [], run: undefined, setup: undefined })).toEqual([
      `${at}.call must be the function to benchmark. Set call to that function.`,
    ])
    expect(run({ call: () => 1, createInput: "x", run: undefined, setup: undefined })).toEqual([
      `${at}.createInput must be a function of n returning the argument list for call. Set createInput to that function.`,
    ])
    expect(run({ call: () => 1, run: undefined, setup: undefined })).toEqual([
      `${at}.createInput must be a function of n returning the argument list for call. Set createInput to that function.`,
    ])
  })

  it("refuses an input key and names createInput, with no alias", () => {
    expect(run({ call: () => 1, input: () => [], run: undefined, setup: undefined })).toEqual([
      `${at}.input was renamed createInput. Rename the key to createInput.`,
      `${at}.createInput must be a function of n returning the argument list for call. Set createInput to that function.`,
    ])
    expect(
      run({
        call: () => 1,
        createInput: () => [],
        input: undefined,
        run: undefined,
        setup: undefined,
      }),
    ).toEqual([])
  })

  it("refuses call/createInput mixed with setup or run, whichever is given", () => {
    const both = `${at} must use either call/createInput or setup/run, not both. Remove one of the two forms.`
    expect(run({ call: () => 1, createInput: () => [], run: () => 1, setup: undefined })).toEqual([
      both,
    ])
    expect(run({ call: () => 1, createInput: () => [], run: undefined, setup: () => 1 })).toEqual([
      both,
    ])
    expect(run({ call: () => 1, createInput: () => [], run: () => 1, setup: () => 1 })).toEqual([
      both,
    ])
  })

  it("reports a missing end-to-end side without crashing", () => {
    const problems = getProblemsOf(wrapWithEndToEnd({ baseline: null, withPackage: undefined }))
    expect(problems).toEqual([
      "endToEnd.baseline.description (the minimal work done WITHOUT the package) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
      "endToEnd.withPackage.description (the same work routed THROUGH the package) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
      "endToEnd.baseline.run must be a function (or give call and createInput). Set run to a function.",
      "endToEnd.withPackage.run must be a function (or give call and createInput). Set run to a function.",
    ])
  })

  it("normalises a call/createInput runnable into setup and run, keeping the rest", () => {
    const calls: unknown[] = []
    const result = defineLoose(
      getSuite(
        {},
        {
          call: (...args: unknown[]) => {
            calls.push(args)
            return "done"
          },
          createInput: (n: number, options: unknown) => [n, options],
          run: undefined,
          setup: undefined,
          extra: "kept",
        },
      ),
    ) as unknown as {
      functions: {
        setup: (n: number, o: unknown) => unknown
        run: (a: unknown[]) => unknown
        extra: string
        call?: unknown
        createInput?: unknown
      }[]
    }
    const [fn] = result.functions
    expect(fn?.extra).toBe("kept")
    expect(fn?.call).toBeUndefined()
    expect(fn?.createInput).toBeUndefined()
    const args = fn?.setup(5, "opts") as unknown[]
    expect(args).toEqual([5, "opts"])
    expect(fn?.run(args)).toBe("done")
    expect(calls).toEqual([[5, "opts"]])
  })
})

describe("benchmarked functions", () => {
  const getFn = (extra: Loose) => getProblemsOf(getSuite({}, extra))
  const at = "functions[0] (sum)"

  it("reports a null entry, with its position and no id", () => {
    expect(getProblemsOf(getSuite({ functions: [null] }))).toEqual([
      'functions[0].id must be kebab-case (letters, digits, "-"). Rename the id in kebab-case.',
      "functions[0].why (why this is benchmarked) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
      "functions[0].poorPerformanceMeans (what slow would mean for a user) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
      "functions[0].expectedComplexity must be one of: constant, logarithmic, linear, linearithmic, quadratic, cubic-or-worse. Set it to one of them.",
      "functions[0].complexityReason (why that big-O) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
      `functions[0].variables must list every variable that could change this benchmark's cost (input size, payload shape, cache state, concurrency...), each marked "swept", "variant" or "fixed". Add the variables list.`,
      "functions[0].run must be a function (or give call and createInput). Set run to a function.",
    ])
  })

  it("needs a kebab-case id, unique across the suite", () => {
    for (const id of ["Sum", "a_b", "-a", "a--b", "", undefined, 3])
      expect(getFn({ id }), String(id)).toContain(
        `functions[0]${id ? ` (${String(id)})` : ""}.id must be kebab-case (letters, digits, "-"). Rename the id in kebab-case.`,
      )
    for (const id of ["a", "a1", "a-b-c"]) expect(getFn({ id })).toEqual([])
    const duplicated = getProblemsOf(
      getSuite({
        functions: [
          (getSuite()["functions"] as Loose[])[0],
          (getSuite()["functions"] as Loose[])[0],
        ],
      }),
    )
    expect(duplicated).toEqual([
      "functions[1] (sum).id is duplicated. Give each function its own id.",
    ])
  })

  it("needs a known complexity class", () => {
    for (const expectedComplexity of [
      "constant",
      "logarithmic",
      "linear",
      "linearithmic",
      "quadratic",
      "cubic-or-worse",
    ])
      expect(getFn({ expectedComplexity })).toEqual([])
    for (const expectedComplexity of ["fast", "", undefined, "toString", "constructor"])
      expect(getFn({ expectedComplexity })).toEqual([
        `${at}.expectedComplexity must be one of: constant, logarithmic, linear, linearithmic, quadratic, cubic-or-worse. Set it to one of them.`,
      ])
  })

  it("validates its own tier ladder and requires the reason for it", () => {
    const withTiers = getFn({ tiers: [10, 100, 1000, 10000, 100000] })
    expect(withTiers).toEqual([
      `${at}.tiersReason (why this function cannot be measured on the standard ladder) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.`,
    ])
    expect(getFn({ tiers: [10, 100, 1000, 10000, 100000], tiersReason: LONG })).toEqual([])
    const bad = getFn({ tiers: [10, 10], tiersReason: LONG })
    expect(bad.length).toBeGreaterThan(0)
    expect(
      bad.every((problem) => problem.startsWith(`${at}.tiers: `) && problem.endsWith(".")),
    ).toBe(true)
  })

  it("reports a null variant, a bad name, a short description and a bad expectation", () => {
    expect(getFn({ variants: [null] })).toEqual([
      `${at}.variants[0].name must be kebab-case. Rename it in kebab-case.`,
      `${at}.variants[0].description must be a real explanation (at least 10 characters), not a placeholder. Write a real explanation.`,
    ])
    expect(getFn({ variants: [{ name: "Bad_Name", description: "x".repeat(10) }] })).toEqual([
      `${at}.variants[0].name must be kebab-case. Rename it in kebab-case.`,
    ])
    expect(getFn({ variants: [{ name: "ok", description: "x".repeat(9) }] })).toHaveLength(1)
    expect(getFn({ variants: [{ name: "ok", description: "x".repeat(10) }] })).toEqual([])
    expect(
      getFn({
        variants: [
          {
            name: "ok",
            description: "x".repeat(10),
            expectedComplexity: "fast",
            complexityReason: LONG,
          },
        ],
      }),
    ).toEqual([
      `${at}.variants[0].expectedComplexity must be one of: constant, logarithmic, linear, linearithmic, quadratic, cubic-or-worse. Set it to one of them.`,
    ])
    expect(
      getFn({
        variants: [{ name: "ok", description: "x".repeat(10), expectedComplexity: "constant" }],
      }),
    ).toEqual([
      `${at}.variants[0].complexityReason (why this variant differs) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.`,
    ])
    expect(
      getFn({
        variants: [
          {
            name: "ok",
            description: "x".repeat(10),
            expectedComplexity: "constant",
            complexityReason: LONG,
          },
        ],
      }),
    ).toEqual([])
  })

  it("requires each excluded case to have a name and a reason of at least ten characters", () => {
    const message = `${at}.notCovered[0] needs a name and a reason it is excluded. Add both to each entry.`
    expect(getFn({ notCovered: [null] })).toEqual([message])
    expect(getFn({ notCovered: [{ name: "x" }] })).toEqual([message])
    expect(getFn({ notCovered: [{ reason: "x".repeat(10) }] })).toEqual([message])
    expect(getFn({ notCovered: [{ name: "x", reason: "x".repeat(9) }] })).toEqual([message])
    expect(getFn({ notCovered: [{ name: 3, reason: "x".repeat(10) }] })).toEqual([message])
    expect(getFn({ notCovered: [{ name: "x", reason: 10 }] })).toEqual([message])
    expect(getFn({ notCovered: [{ name: "x", reason: "x".repeat(10) }] })).toEqual([])
    expect(getFn({ notCovered: [{ name: "x", reason: "x".repeat(10) }, null] })).toEqual([
      `${at}.notCovered[1] needs a name and a reason it is excluded. Add both to each entry.`,
    ])
  })
})

describe("how a function is called in the end-to-end run", () => {
  const getE2e = (inEndToEnd: unknown, extra: Loose[] = []) =>
    getProblemsOf(
      getSuite({
        functions: [{ ...(getSuite()["functions"] as Loose[])[0], inEndToEnd }, ...extra],
      }),
    )
  const at = "functions[0] (sum).inEndToEnd"

  it("is optional, needs a description, and calls per operation as a number or a function", () => {
    expect(getProblemsOf(getSuite({}, { inEndToEnd: undefined }))).toEqual([])
    expect(getE2e({ callsPerOperation: 2, description: "x".repeat(10) })).toEqual([])
    expect(getE2e({ callsPerOperation: () => 2, description: "x".repeat(10) })).toEqual([])
    expect(getE2e({ callsPerOperation: 2, description: "x".repeat(9) })).toEqual([
      `${at}.description (how the end-to-end run calls it) must be a real explanation (at least 10 characters), not a placeholder. Write a real explanation.`,
    ])
    for (const callsPerOperation of ["2", undefined, null, {}])
      expect(getE2e({ callsPerOperation, description: "x".repeat(10) })).toEqual([
        `${at}.callsPerOperation must be a number or a function of n. Set it to a number or a function.`,
      ])
  })

  it("accepts only a list of function ids that exist and are not itself", () => {
    const base = { callsPerOperation: 1, description: "x".repeat(10) }
    const other = { ...(getSuite()["functions"] as Loose[])[0], id: "other" }
    expect(getE2e({ ...base, includes: ["other"] }, [other])).toEqual([])
    expect(getE2e({ ...base, includes: [] })).toEqual([])
    const notList = `${at}.includes must be a list of function ids. Set it to a list of ids.`
    expect(getE2e({ ...base, includes: "other" }, [other])).toEqual([notList])
    expect(getE2e({ ...base, includes: [3] }, [other])).toEqual([notList])
    expect(getE2e({ ...base, includes: ["other", 3] }, [other])).toEqual([notList])
    expect(getE2e({ ...base, includes: [3, "other"] }, [other])).toEqual([notList])
    expect(getE2e({ ...base, includes: ["sum"] })).toEqual([
      `${at}.includes cannot list itself. Remove its own id from the list.`,
    ])
    expect(getE2e({ ...base, includes: ["ghost", "other"] }, [other])).toEqual([
      `${at}.includes names "ghost", which is not a function in this suite. Fix the id or add that function.`,
    ])
  })
})

describe("a function that depends on more than one variable", () => {
  const at = "functions[0] (sum).sweeps[0]"
  const vars = [
    SWEPT,
    { name: "width", how: "swept", description: "How wide each item is." },
    { name: "depth", how: "swept", description: "How deep each item nests." },
  ]
  const sweep = (extra: Loose = {}): Loose => ({
    variable: "width",
    description: "How wide each item is.",
    baseValue: 4,
    expectedComplexity: "linear",
    complexityReason: LONG,
    ...extra,
  })
  const getProblems = (sweeps: unknown, variables: unknown[] = vars) =>
    getProblemsOf(getSuite({}, { variables, sweeps }))

  it("accepts a documented sweep of another variable, in every field it may carry", () => {
    expect(
      getProblems([
        sweep(),
        sweep({ variable: "depth", primaryValue: 10, tiers: [5, 10, 15, 20] }),
      ]),
    ).toEqual([])
    expect(getProblems(undefined)).toEqual([])
  })
  it("passes the sweeps through to the frozen suite", () => {
    const defined = defineLoose(
      getSuite({}, { variables: vars, sweeps: [sweep()] }),
    ) as unknown as { functions: { sweeps: unknown[] }[] }
    expect(defined.functions[0]?.sweeps).toHaveLength(1)
  })
  it("needs a list with something in it", () => {
    for (const sweeps of [[], "width", {}, null]) {
      expect(getProblems(sweeps), JSON.stringify(sweeps)).toEqual([
        "functions[0] (sum).sweeps must list at least one variable, or be left out. Add a variable or remove sweeps.",
      ])
    }
  })
  it("needs a kebab-case name that is neither the suite's unit nor already listed", () => {
    expect(getProblems([sweep({ variable: "Width" })])).toContain(
      `${at}.variable must be kebab-case. Rename it in kebab-case.`,
    )
    expect(getProblems([sweep({ variable: undefined })])).toContain(
      `${at}.variable must be kebab-case. Rename it in kebab-case.`,
    )
    expect(getProblems([sweep({ variable: "item" })])).toContain(
      `${at}.variable "item" is the suite's own unit, which is always swept. Remove it from the sweeps.`,
    )
    expect(getProblems([sweep(), sweep()])).toContain(
      'functions[0] (sum).sweeps[1].variable "width" is listed twice. Remove the duplicate.',
    )
  })
  it("needs a description, a base value, a growth class and the reason for it", () => {
    expect(getProblems([sweep({ description: "short" })])).toEqual([
      `${at}.description must be a real explanation (at least 10 characters), not a placeholder. Write a real explanation.`,
    ])
    for (const baseValue of [0, -1, 1.5, "4", undefined]) {
      expect(getProblems([sweep({ baseValue })]), String(baseValue)).toEqual([
        `${at}.baseValue must be a positive integer: the value held while another variable is swept. Set it to a positive integer.`,
      ])
    }
    expect(getProblems([sweep({ primaryValue: 0 })])).toEqual([
      `${at}.primaryValue must be a positive integer: the value the unit is held at while this one is swept (default: the typical size). Set it to a positive integer.`,
    ])
    expect(getProblems([sweep({ expectedComplexity: "fast" })])).toEqual([
      `${at}.expectedComplexity must be one of: constant, logarithmic, linear, linearithmic, quadratic, cubic-or-worse. Set it to one of them.`,
    ])
    expect(getProblems([sweep({ complexityReason: "x" })])).toEqual([
      `${at}.complexityReason (why that big-O) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.`,
    ])
  })
  it("checks a ladder of its own like any other", () => {
    expect(getProblems([sweep({ tiers: [1, 2] })])).toEqual([
      `${at}.tiers: tiers must list at least 4 sizes, or the growth rate (big-O) cannot be estimated. Add more sizes. Fix the tier list.`,
    ])
  })
  it("must also be listed among the function's variables as swept", () => {
    expect(getProblems([sweep()], [SWEPT])).toEqual([
      `${at}.variable "width" must also be listed in functions[0] (sum).variables as "swept". Add it to the variables list.`,
    ])
    expect(
      getProblems(
        [sweep()],
        [SWEPT, { name: "width", how: "fixed", value: 4, description: "How wide it is." }],
      ),
    ).toEqual([
      `${at}.variable "width" must also be listed in functions[0] (sum).variables as "swept". Add it to the variables list.`,
    ])
  })
  it("asks for the variables list when it is missing altogether", () => {
    // @ts-expect-error: a JavaScript caller can pass a value the type forbids, and this is the guard that handles it
    expect(getProblems([sweep()], null)).toContain(
      `${at}.variable "width" must also be listed in functions[0] (sum).variables as "swept". Add it to the variables list.`,
    )
  })
  it("tolerates a null entry, reporting each gap in it", () => {
    expect(getProblems([null])).toContain(
      `${at}.variable must be kebab-case. Rename it in kebab-case.`,
    )
  })
})

describe("covers and notBenchmarked", () => {
  const at = "functions[0] (sum).covers"
  const wrapWithCovers = (covers: unknown, fnExtra: Loose = {}) =>
    getProblemsOf(getSuite({}, { covers, ...fnExtra }))
  const sweeps = [
    {
      variable: "width",
      description: "How wide each item is.",
      baseValue: 4,
      expectedComplexity: "linear",
      complexityReason: LONG,
    },
  ]
  const vars = [SWEPT, { name: "width", how: "swept", description: "How wide each item is." }]

  it("accepts every form of accounting, for each parameter or key", () => {
    expect(
      wrapWithCovers(
        {
          load: {
            schema: "swept",
            "options.width": "sweep:width",
            "options.mode": "variant:cold",
            "options.cache": "fixed: reset before every sample",
            "options.strict": "not covered: only changes the message",
          },
        },
        { variables: vars, sweeps, variants: [{ name: "cold", description: "A cold start." }] },
      ),
    ).toEqual([])
    expect(wrapWithCovers(undefined)).toEqual([])
  })
  it("needs a map of functions to parameters", () => {
    for (const covers of [[], "x", null, 3]) {
      expect(wrapWithCovers(covers), JSON.stringify(covers)).toEqual([
        "functions[0] (sum).covers must map each public function it exercises to its parameters. Add the covers map.",
      ])
    }
    for (const parameters of [[], "x", null]) {
      expect(wrapWithCovers({ load: parameters }), JSON.stringify(parameters)).toEqual([
        `${at}.load must map each parameter or key to what the benchmark does with it. Write what the benchmark does with each one.`,
      ])
    }
  })
  it("rejects an accounting that is not one of the forms, with the forms", () => {
    expect(wrapWithCovers({ load: { a: "maybe", b: "fixed: short" } })).toEqual([
      `${at}.load.a must be "swept", "sweep:<variable>", "variant:<name>", "fixed: <why>" or "not covered: <why>" (a reason is at least 10 characters). Set it to one of those forms.`,
      `${at}.load.b must be "swept", "sweep:<variable>", "variant:<name>", "fixed: <why>" or "not covered: <why>" (a reason is at least 10 characters). Set it to one of those forms.`,
    ])
  })
  it("only lets a sweep or a variant be named when the function declares it", () => {
    expect(wrapWithCovers({ load: { a: "sweep:width" } })).toEqual([
      `${at}.load.a names the sweep "width", which functions[0] (sum) does not declare. Declare that sweep or fix the name.`,
    ])
    expect(wrapWithCovers({ load: { a: "variant:cold" } })).toEqual([
      `${at}.load.a names the variant "cold", which functions[0] (sum) does not declare. Declare that variant or fix the name.`,
    ])
    expect(wrapWithCovers({ load: { a: "sweep:width" } }, { variables: vars, sweeps })).toEqual([])
  })
  it("needs a real reason for each function left out", () => {
    expect(getProblemsOf(getSuite({ notBenchmarked: { load: "because" } }))).toEqual([
      "notBenchmarked.load (why it has no benchmark) must be a real explanation (at least 20 characters), not a placeholder. Write a real explanation.",
    ])
    expect(getProblemsOf(getSuite({ notBenchmarked: { load: LONG } }))).toEqual([])
    for (const value of [[], "x", null]) {
      expect(getProblemsOf(getSuite({ notBenchmarked: value })), JSON.stringify(value)).toEqual([
        "notBenchmarked must map each public function it leaves out to the reason. Write a reason for each function.",
      ])
    }
  })
})

describe("sentences BENCHMARKS.md prints from the suite", () => {
  const long = `This ${"very ".repeat(24)}long sentence.`
  const TAIL =
    'has a sentence of 27 words ("This very very very very very very very ..."). BENCHMARKS.md prints it as written. Split it into sentences of at most 25 words.'
  it("rejects a sentence over 25 words, naming the field and how it starts", () => {
    const [problem, ...rest] = getProblemsOf(
      getSuite({}, { why: `Short first. ${long} Short last.` }),
    )
    expect(rest).toEqual([])
    expect(problem).toMatch(/^functions\[0\] \(sum\)\.why /u)
    expect(problem).toContain(TAIL)
  })
  it("counts a code span as a word, and neither double spaces nor line breaks as words", () => {
    const words = "word ".repeat(24)
    const getProblems = (why: string) => getProblemsOf(getSuite({}, { why }))
    expect(getProblems(`${words}\`a b\`.`)).toEqual([])
    expect(getProblems(`${words}\`a b\` end.`)).toHaveLength(1)
    expect(getProblems(`  ${"word  ".repeat(24)}\n end.  Next one.`)).toEqual([])
    expect(getProblems(`First one.  ${"word  ".repeat(25)}end.`)).toEqual([
      expect.stringContaining(
        'has a sentence of 26 words ("word word word word word word word word ...")',
      ),
    ])
  })
  it("counts a code span as one word and accepts 25 words", () => {
    const twentyFive = `${"word ".repeat(24)}\`a b c d e f\`.`
    expect(getProblemsOf(getSuite({}, { why: twentyFive }))).toEqual([])
  })
  it("checks a notCovered reason the same way", () => {
    const [problem, ...rest] = getProblemsOf(
      getSuite({}, { notCovered: [{ name: "cache", reason: long }] }),
    )
    expect(rest).toEqual([])
    expect(problem).toMatch(/^functions\[0\] \(sum\)\.notCovered\[0\]\.reason /u)
    expect(problem).toContain(TAIL)
  })
})
