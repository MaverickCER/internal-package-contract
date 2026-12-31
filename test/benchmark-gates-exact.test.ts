import { describe, expect, it } from "vitest"
import {
  DEFAULT_GATES,
  getComplexityFindings,
  getEnvironmentNotes,
  evaluateGates,
  getOverheadFindings,
  resolveGates,
  getUndeterminedFindings,
} from "../scripts/benchmark/gates.mjs"

const run = ({
  overheadPercent,
  baselineMs,
  extra = {},
  typicalExtra = {},
}: {
  overheadPercent: number | null
  baselineMs: number
  extra?: object
  typicalExtra?: object
}) => ({
  analysis: {
    cost: { typical: { n: 640, baselineMs, overheadPercent, ...typicalExtra } },
    ...extra,
  },
})
const handleCpu = (results: object, cpuModel: string) => ({
  ...results,
  metadata: { environment: { cpuModel } },
})
const GATES = resolveGates(undefined)
const getOver = (now: object | undefined, then: object | null | undefined) =>
  getOverheadFindings(now, [{ name: "ref", results: then }], GATES)

describe("gates -- complexity", () => {
  it("fails once per function whose class differs, naming both notations and the fit", () => {
    const findings = getComplexityFindings({
      analysis: {
        complexity: {
          "fn:a": {
            agreement: "differs",
            expectedNotation: "O(n)",
            notation: "O(n²)",
            exponent: 2.004,
            rSquared: 0.9876,
          },
          "fn:b": { agreement: "differs", expected: "constant", class: "linear" },
          "fn:c": { agreement: "matches" },
          "fn:d": null,
        },
      },
    })
    expect(findings).toEqual([
      {
        level: "fail",
        kind: "complexity",
        message:
          "`fn:a`: documented O(n), measured O(n²) (exponent 2.00, R² 0.99). Either the code regressed or the documented big-O is wrong; decide which and fix it.",
      },
      {
        level: "fail",
        kind: "complexity",
        message:
          "`fn:b`: documented constant, measured linear (exponent n/a, R² n/a). Either the code regressed or the documented big-O is wrong; decide which and fix it.",
      },
    ])
  })

  it("finds nothing without an analysis", () => {
    expect(getComplexityFindings(undefined)).toEqual([])
    expect(getComplexityFindings({})).toEqual([])
  })
})

describe("gates -- undetermined big-O", () => {
  it("warns, never fails, once per group whose class could not be determined, with why", () => {
    const findings = getUndeterminedFindings({
      analysis: {
        complexity: {
          "fn:a": {
            class: null,
            reason: "insufficient-data",
            points: 1,
            variable: "item",
            expectedNotation: "O(n)",
          },
          "fn:b": { class: null },
          "fn:c": { class: "linear", agreement: "matches" },
          "fn:d": null,
          "fn:e": {},
        },
      },
    })
    expect(findings).toEqual([
      {
        level: "warn",
        kind: "complexity-undetermined",
        message:
          "`fn:a` (varying item): the big-O could not be determined: only 1 item size gave a usable measurement, and a growth rate needs at least 2. It is not checked against the documented O(n).",
      },
      {
        level: "warn",
        kind: "complexity-undetermined",
        message:
          "`fn:b`: the big-O could not be determined: the results record no reason, because they were written before reasons were recorded. Run the benchmark again to get one. It is not checked against its documentation.",
      },
    ])
  })
  it("finds nothing without an analysis", () => {
    expect(getUndeterminedFindings(undefined)).toEqual([])
    expect(getUndeterminedFindings({})).toEqual([])
  })
  it("is part of every evaluation, even with the complexity gate off", () => {
    const current = { analysis: { complexity: { "fn:a": { class: null } } } }
    expect(evaluateGates({ current }).map((f) => f.kind)).toEqual(["complexity-undetermined"])
    expect(evaluateGates({ current, gates: { complexity: false } }).map((f) => f.kind)).toEqual([
      "complexity-undetermined",
    ])
  })
})

describe("gates -- normalized overhead", () => {
  it("reads the typical row only when it has a numeric baseline", () => {
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver({ analysis: { cost: {} } }, run({ overheadPercent: 100, baselineMs: 10 })),
    ).toEqual([])
    expect(getOver({ analysis: {} }, run({ overheadPercent: 100, baselineMs: 10 }))).toEqual([])
    expect(getOver({}, run({ overheadPercent: 100, baselineMs: 10 }))).toEqual([])
    expect(getOver(undefined, run({ overheadPercent: 100, baselineMs: 10 }))).toEqual([])
    expect(
      getOver(
        { analysis: { cost: { typical: { overheadPercent: 500 } } } },
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([])
    expect(
      getOver(run({ overheadPercent: 500, baselineMs: 10 }), {
        analysis: { cost: { typical: { overheadPercent: 100 } } },
      }),
    ).toEqual([])
    expect(
      getOver(run({ overheadPercent: 500, baselineMs: 10 }), { analysis: { cost: {} } }),
    ).toEqual([])
    expect(getOver(run({ overheadPercent: 500, baselineMs: 10 }), { analysis: {} })).toEqual([])
  })

  it("skips a missing, empty or zero reference, and a missing or negative or null current overhead", () => {
    expect(getOver(run({ overheadPercent: 500, baselineMs: 10 }), null)).toEqual([])
    expect(getOver(run({ overheadPercent: 500, baselineMs: 10 }), undefined)).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 10 }),
        run({ overheadPercent: 0, baselineMs: 10 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 10 }),
        run({ overheadPercent: null, baselineMs: 10 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: null, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: -5, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([])
  })

  it("judges a baseline exactly at the noise floor, and skips one below it", () => {
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 0.005 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 0.004 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 0.005 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver(
        run({ overheadPercent: 500, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 0.004 }),
      ),
    ).toEqual([])
  })

  it("allows 50% growth for millisecond-scale work and 70% below a millisecond, exclusive of the limit", () => {
    expect(
      getOver(
        run({ overheadPercent: 150, baselineMs: 1 }),
        run({ overheadPercent: 100, baselineMs: 1 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 151, baselineMs: 1 }),
        run({ overheadPercent: 100, baselineMs: 1 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver(
        run({ overheadPercent: 170, baselineMs: 0.999 }),
        run({ overheadPercent: 100, baselineMs: 0.999 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 171, baselineMs: 0.999 }),
        run({ overheadPercent: 100, baselineMs: 0.999 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver(
        run({ overheadPercent: 160, baselineMs: 0.999 }),
        run({ overheadPercent: 100, baselineMs: 0.999 }),
      ),
    ).toEqual([])
    expect(
      getOver(
        run({ overheadPercent: 160, baselineMs: 1 }),
        run({ overheadPercent: 100, baselineMs: 1 }),
      ),
    ).toHaveLength(1)
  })

  it("explains a failure with both figures, the growth, the allowance and the intervals", () => {
    expect(
      getOver(
        run({ overheadPercent: 300, baselineMs: 10 }),
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([
      {
        level: "fail",
        kind: "normalized-overhead",
        message:
          "Overhead relative to the baseline grew from 100.0% (ref) to 300.0%, up 200%, over the 50% allowed for work this fast, and the change (200.0 points) is outside the measurements' 95% intervals (no interval here, no interval then).",
      },
    ])
    expect(
      getOver(
        run({
          overheadPercent: 300,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 20 },
        }),
        run({
          overheadPercent: 100,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 5 },
        }),
      ),
    ).toEqual([
      {
        level: "fail",
        kind: "normalized-overhead",
        message:
          "Overhead relative to the baseline grew from 100.0% (ref) to 300.0%, up 200%, over the 50% allowed for work this fast, and the change (200.0 points) is outside the measurements' 95% intervals (±20.0 points here, ±5.0 points then).",
      },
    ])
  })

  it("is silent when the current run has no overhead figure at all", () => {
    expect(
      getOver(
        { analysis: { cost: { typical: { n: 640, baselineMs: 10 } } } },
        run({ overheadPercent: 100, baselineMs: 10 }),
      ),
    ).toEqual([])
  })

  it("treats a change exactly as wide as the intervals as inside them", () => {
    expect(
      getOver(
        run({
          overheadPercent: 30,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 10 },
        }),
        run({
          overheadPercent: 10,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 10 },
        }),
      )[0]?.level,
    ).toBe("note")
    expect(
      getOver(
        run({
          overheadPercent: 31,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 10 },
        }),
        run({
          overheadPercent: 10,
          baselineMs: 10,
          extra: {},
          typicalExtra: { overheadCi95Percent: 10 },
        }),
      )[0]?.level,
    ).toBe("fail")
  })

  it("notes, and does not fail, a growth that sits inside the two runs' 95% intervals", () => {
    // 1.1% -> 9.9% is +800%, but with ±6 and ±4 points of interval the 8.8-point change is noise.
    expect(
      getOver(
        run({
          overheadPercent: 9.9,
          baselineMs: 795,
          extra: {},
          typicalExtra: { overheadCi95Percent: 6 },
        }),
        run({
          overheadPercent: 1.1,
          baselineMs: 795,
          extra: {},
          typicalExtra: { overheadCi95Percent: 4 },
        }),
      ),
    ).toEqual([
      {
        level: "note",
        kind: "normalized-overhead-within-interval",
        message:
          "Overhead relative to the baseline grew from 1.1% (ref) to 9.9%, up 800%, over the 50% allowed for work this fast, but the change (8.8 points) is inside the measurements' 95% intervals (±6.0 points here, ±4.0 points then): not a regression this run can see.",
      },
    ])
    // One interval is enough to carry the change; an interval that falls short is not.
    expect(
      getOver(
        run({
          overheadPercent: 9.9,
          baselineMs: 795,
          extra: {},
          typicalExtra: { overheadCi95Percent: 9 },
        }),
        run({ overheadPercent: 1.1, baselineMs: 795 }),
      ),
    ).toHaveLength(1)
    expect(
      getOver(
        run({
          overheadPercent: 9.9,
          baselineMs: 795,
          extra: {},
          typicalExtra: { overheadCi95Percent: 9 },
        }),
        run({ overheadPercent: 1.1, baselineMs: 795 }),
      )[0]?.level,
    ).toBe("note")
    expect(
      getOver(
        run({
          overheadPercent: 9.9,
          baselineMs: 795,
          extra: {},
          typicalExtra: { overheadCi95Percent: 8 },
        }),
        run({ overheadPercent: 1.1, baselineMs: 795 }),
      )[0]?.level,
    ).toBe("fail")
  })

  it("reports, and does not judge, a reference measured on another CPU model, unless it is the same-machine reference", () => {
    expect(
      getOver(
        handleCpu(run({ overheadPercent: 300, baselineMs: 10 }), "EPYC 7763"),
        handleCpu(run({ overheadPercent: 100, baselineMs: 10 }), "EPYC 9V74"),
      ),
    ).toEqual([
      {
        level: "note",
        kind: "normalized-overhead-unjudged",
        message:
          "Overhead relative to the baseline is 300.0% here and was 100.0% (ref), but that run was on EPYC 9V74 and this one on EPYC 7763: the ratio is not judged across machines.",
      },
    ])
    expect(
      getOver(
        handleCpu(run({ overheadPercent: 300, baselineMs: 10 }), "EPYC 7763"),
        handleCpu(run({ overheadPercent: 100, baselineMs: 10 }), "EPYC 7763"),
      )[0]?.level,
    ).toBe("fail")
    expect(
      getOver(
        handleCpu(run({ overheadPercent: 300, baselineMs: 10 }), "EPYC 7763"),
        run({ overheadPercent: 100, baselineMs: 10 }),
      )[0]?.level,
    ).toBe("fail")
    expect(
      getOver(
        run({ overheadPercent: 300, baselineMs: 10 }),
        handleCpu(run({ overheadPercent: 100, baselineMs: 10 }), "EPYC 9V74"),
      )[0]?.level,
    ).toBe("fail")
    const judged = getOverheadFindings(
      handleCpu(run({ overheadPercent: 300, baselineMs: 10 }), "EPYC 7763"),
      [
        {
          name: "main measured on this runner",
          results: handleCpu(run({ overheadPercent: 100, baselineMs: 10 }), "EPYC 9V74"),
          sameMachine: true,
        },
      ],
      GATES,
    )
    expect(judged[0]?.level).toBe("fail")
    expect(judged[0]?.message).toContain("; both were measured on this runner in this job.")
  })

  it("honours overridden limits and floors", () => {
    const loose = resolveGates({
      normalizedOverheadMaxIncreasePercent: { millisecondScale: 500 },
      noiseFloorBaselineMs: 50,
    })
    expect(
      getOverheadFindings(
        run({ overheadPercent: 300, baselineMs: 10 }),
        [{ name: "r", results: run({ overheadPercent: 100, baselineMs: 10 }) }],
        loose,
      ),
    ).toEqual([])
    expect(
      getOverheadFindings(
        run({ overheadPercent: 900, baselineMs: 40 }),
        [{ name: "r", results: run({ overheadPercent: 100, baselineMs: 40 }) }],
        loose,
      ),
    ).toEqual([])
    expect(resolveGates({ complexity: false }).complexity).toBe(false)
    expect(resolveGates(undefined)).toEqual(DEFAULT_GATES)
  })
})

describe("gates -- environment notes", () => {
  const getEnv = (nodeVersion?: string, cpuModel?: string) => ({
    metadata: { environment: { nodeVersion, cpuModel } },
  })

  it("notes a different Node major, ignoring a leading v", () => {
    expect(getEnvironmentNotes(getEnv("v20.1.0"), getEnv("v22.0.0"))).toEqual([
      {
        level: "note",
        kind: "environment",
        message:
          "The previous run used Node v20.1.0 and this one Node v22.0.0: raw time deltas are not comparable (the engine differs), only the same-run gates are meaningful.",
      },
    ])
    expect(getEnvironmentNotes(getEnv("v22.1.0"), getEnv("22.9.0"))).toEqual([])
    expect(getEnvironmentNotes(getEnv("22.1.0"), getEnv("v22.9.0"))).toEqual([])
    expect(getEnvironmentNotes(getEnv("20.0.0"), getEnv("22.0.0"))).toHaveLength(1)
  })

  it("notes a different CPU model", () => {
    expect(getEnvironmentNotes(getEnv(undefined, "A"), getEnv(undefined, "B"))).toEqual([
      {
        level: "note",
        kind: "environment",
        message:
          "The previous run was on A and this one on B: raw time deltas compare two different machines.",
      },
    ])
    expect(getEnvironmentNotes(getEnv(undefined, "A"), getEnv(undefined, "A"))).toEqual([])
    expect(getEnvironmentNotes(getEnv(undefined, undefined), getEnv(undefined, "B"))).toEqual([])
    expect(getEnvironmentNotes(getEnv(undefined, "A"), getEnv(undefined, undefined))).toEqual([])
    expect(getEnvironmentNotes(getEnv("v20.0.0"), getEnv(undefined))).toEqual([])
    expect(getEnvironmentNotes(getEnv(undefined), getEnv("v20.0.0"))).toEqual([])
  })

  it("gives both notes when both differ, and none when either run lacks an environment", () => {
    expect(getEnvironmentNotes(getEnv("20.0.0", "A"), getEnv("22.0.0", "B"))).toHaveLength(2)
    expect(getEnvironmentNotes(null, getEnv("22.0.0"))).toEqual([])
    expect(getEnvironmentNotes(getEnv("22.0.0"), undefined)).toEqual([])
    expect(getEnvironmentNotes(getEnv("22.0.0"), {})).toEqual([])
    expect(getEnvironmentNotes({}, getEnv("22.0.0"))).toEqual([])
    expect(getEnvironmentNotes({ metadata: {} }, getEnv("22.0.0"))).toEqual([])
    expect(getEnvironmentNotes(getEnv("22.0.0"), { metadata: {} })).toEqual([])
  })
})

describe("gates -- evaluateGates", () => {
  it("combines complexity, overhead against the previous run and the release, and environment notes", () => {
    const current = {
      ...run({
        overheadPercent: 400,
        baselineMs: 10,
        extra: { complexity: { "fn:a": { agreement: "differs" } } },
      }),
      metadata: { environment: { nodeVersion: "v22.0.0" } },
    }
    const previous = {
      ...run({ overheadPercent: 100, baselineMs: 10 }),
      metadata: { environment: { nodeVersion: "v20.0.0" } },
    }
    const release = run({ overheadPercent: 100, baselineMs: 10 })
    const findings = evaluateGates({ previous, release, current })
    expect(findings.map((f) => f.kind)).toEqual([
      "complexity",
      "normalized-overhead",
      "normalized-overhead",
      "environment",
    ])
    expect(findings[1]?.message).toContain("(last run on main)")
    expect(findings[2]?.message).toContain("(last release)")
    const withMain = evaluateGates({
      previous,
      release,
      sameMachineMain: run({ overheadPercent: 100, baselineMs: 10 }),
      current,
    })
    expect(withMain.map((f) => f.kind)).toEqual([
      "complexity",
      "normalized-overhead",
      "normalized-overhead",
      "normalized-overhead",
      "environment",
    ])
    expect(withMain[3]?.message).toContain("(main measured on this runner)")
    expect(withMain[3]?.message).toContain("both were measured on this runner in this job")
  })

  it("notes a same-runner reference that yielded no figure, and says nothing of the kind without one", () => {
    const current = run({ overheadPercent: 400, baselineMs: 10 })
    const withEmptyMain = evaluateGates({ current, sameMachineMain: {} })
    expect(withEmptyMain.map((f) => f.kind)).toEqual(["normalized-overhead-unjudged"])
    expect(withEmptyMain[0]?.level).toBe("note")
    expect(withEmptyMain[0]?.message).toBe(
      "main could not be measured on this runner for this suite (main measured on this runner), so the overhead ratio is judged only against committed results from this CPU model.",
    )
    expect(evaluateGates({ current })).toEqual([])
    expect(evaluateGates({ current, sameMachineMain: undefined })).toEqual([])
  })

  it("leaves complexity out when the gate is switched off", () => {
    const current = run({
      overheadPercent: 100,
      baselineMs: 10,
      extra: { complexity: { "fn:a": { agreement: "differs" } } },
    })
    expect(evaluateGates({ current, gates: { complexity: false } })).toEqual([])
    expect(evaluateGates({ current, gates: { complexity: true } })).toHaveLength(1)
  })

  it("finds nothing for no current results", () => {
    expect(
      evaluateGates({
        previous: run({ overheadPercent: 100, baselineMs: 10 }),
        release: run({ overheadPercent: 100, baselineMs: 10 }),
      }),
    ).toEqual([])
  })
})
