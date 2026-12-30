import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { COVERAGE_THRESHOLDS, COVERAGE_CHECK } from "../checks/coverage.js"
import { makeContext, makeResult, makeScopedContext } from "./support.js"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-coverage-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

function writeSummary(total: Record<string, { pct: number }>): void {
  mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
  writeFileSync(
    path.join(process.cwd(), "coverage/coverage-summary.json"),
    JSON.stringify({ total }),
    "utf8",
  )
}

describe("coverage", () => {
  it("passes when every metric meets its threshold, exactly", async () => {
    writeSummary({
      lines: { pct: 95 },
      statements: { pct: 95 },
      functions: { pct: 100 },
      branches: { pct: 90 },
    })
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        "Coverage thresholds met (lines 95%, statements 95%, functions 100%, branches 90%).",
    })
  })

  it("passes at exactly the threshold boundary (< fails; >= passes)", async () => {
    writeSummary({
      lines: { pct: COVERAGE_THRESHOLDS.lines },
      statements: { pct: 95 },
      functions: { pct: 100 },
      branches: { pct: 90 },
    })
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("pass")
  })

  it("fails, naming the shortfall, when a metric is below threshold", async () => {
    const shortfall = COVERAGE_THRESHOLDS.lines - 50
    writeSummary({
      lines: { pct: 50 },
      statements: { pct: 95 },
      functions: { pct: 100 },
      branches: { pct: 90 },
    })
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      `lines: 50% < ${String(COVERAGE_THRESHOLDS.lines)}% required (${shortfall.toFixed(2)} points short)`,
    )
  })

  it("fails, listing every shortfall with the exact heading, when multiple metrics miss", async () => {
    writeSummary({
      lines: { pct: 50 },
      statements: { pct: 60 },
      functions: { pct: 100 },
      branches: { pct: 90 },
    })
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Coverage thresholds not met. Add tests until each metric reaches its threshold:",
        "- lines: 50% < 80% required (30.00 points short). Add tests for the uncovered code.",
        "- statements: 60% < 80% required (20.00 points short). Add tests for the uncovered code.",
      ].join("\n"),
    })
  })

  it("fails with one clear 'no source yet' rationale (not four vague bullets) when every metric is V8's 0/0 Unknown sentinel", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({
        total: {
          lines: { pct: "Unknown" },
          statements: { pct: "Unknown" },
          functions: { pct: "Unknown" },
          branches: { pct: "Unknown" },
        },
      }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Coverage: 0 statements instrumented: there is no source under `src/` for Tests to cover yet. Add source files (and tests for them); this check starts scoring once Tests instruments real code.",
    })
  })

  it("fails listing every metric missing (not the 'no source' message) when total is present but empty", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({ total: {} }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      [
        "Coverage thresholds not met. Add tests until each metric reaches its threshold:",
        "- lines: percentage missing or invalid. Add the json-summary reporter to the coverage config.",
        "- statements: percentage missing or invalid. Add the json-summary reporter to the coverage config.",
        "- functions: percentage missing or invalid. Add the json-summary reporter to the coverage config.",
        "- branches: percentage missing or invalid. Add the json-summary reporter to the coverage config.",
      ].join("\n"),
    )
  })

  it("falls through to the per-metric message (not 'no source') when only some metrics are Unknown", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({
        total: {
          lines: { pct: "Unknown" },
          statements: { pct: 50 },
          functions: { pct: 100 },
          branches: { pct: 90 },
        },
      }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Coverage thresholds not met. Add tests until each metric reaches its threshold:",
        "- lines: percentage missing or invalid. Add the json-summary reporter to the coverage config.",
        "- statements: 50% < 80% required (30.00 points short). Add tests for the uncovered code.",
      ].join("\n"),
    })
  })

  it("does not throw when a metric entry itself is null (falls through to the per-metric message)", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({
        total: {
          lines: null,
          statements: { pct: 95 },
          functions: { pct: 100 },
          branches: { pct: 90 },
        },
      }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("lines: percentage missing or invalid")
  })

  it("fails when a metric's percentage is missing or not a finite number", async () => {
    writeSummary({
      lines: { pct: Number.NaN },
      statements: { pct: 95 },
      functions: { pct: 100 },
      branches: { pct: 90 },
    })
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("lines: percentage missing or invalid")
  })

  it("fails when a metric's percentage is a number but not finite (Infinity) -- via a raw summary so it survives as an actual Infinity, not JSON.stringify's own Infinity->null coercion", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    // `1e999` overflows to `Infinity` once JSON.parse converts it to a double: unlike
    // `JSON.stringify(Infinity)`, which `writeSummary` would silently turn into `null`.
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      '{"total":{"lines":{"pct":1e999},"statements":{"pct":95},"functions":{"pct":100},"branches":{"pct":90}}}',
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("lines: percentage missing or invalid")
  })

  it("fails when a metric is entirely absent from total (never throws)", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({
        total: { statements: { pct: 95 }, functions: { pct: 100 }, branches: { pct: 90 } },
      }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("lines: percentage missing or invalid")
  })

  it("fails when coverage-summary.json has no total section", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(path.join(process.cwd(), "coverage/coverage-summary.json"), "{}", "utf8")
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Coverage: coverage-summary.json has no `total` section. Run `npm run test:coverage` to write it again.",
    })
  })

  it("fails when total is a non-object primitive", async () => {
    mkdirSync(path.join(process.cwd(), "coverage"), { recursive: true })
    writeFileSync(
      path.join(process.cwd(), "coverage/coverage-summary.json"),
      JSON.stringify({ total: "not an object" }),
      "utf8",
    )
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Coverage: coverage-summary.json has no `total` section. Run `npm run test:coverage` to write it again.",
    })
  })

  it("warns (does not fail) when Tests already failed and produced no summary", async () => {
    const result = await COVERAGE_CHECK.policy(
      makeContext(makeResult(), {
        evidence: {
          version: 1,
          startedAt: "",
          completedAt: "",
          durationMs: 0,
          checks: { Tests: makeResult({ exitCode: 1 }) },
        },
      }),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale:
        "Coverage: not evaluated, because the `Tests` run did not pass (see `Tests`). Fix `Tests` first, then run the check again.",
    })
  })

  it("fails (not warn) when Tests exited 0 but the summary is still missing", async () => {
    const result = await COVERAGE_CHECK.policy(
      makeContext(makeResult(), {
        evidence: {
          version: 1,
          startedAt: "",
          completedAt: "",
          durationMs: 0,
          checks: { Tests: makeResult({ exitCode: 0 }) },
        },
      }),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("no coverage/coverage-summary.json")
  })

  it("fails when no summary exists and Tests is not known to have failed", async () => {
    const result = await COVERAGE_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("no coverage/coverage-summary.json")
  })
})

describe("coverage -- a narrowed run", () => {
  const getNarrowed = (tests: string[]) => ({
    scope: {
      schemaVersion: 1 as const,
      scope: "affected" as const,
      reason: "r",
      changedFiles: [],
      tests,
      sources: [],
      mutate: [],
    },
  })

  it("does not weigh the package-wide aggregate, and says why, without reading any summary", async () => {
    const result = await COVERAGE_CHECK.policy({
      ...makeContext(makeResult()),
      ...getNarrowed(["test/a.test.ts", "test/b.test.ts"]),
    })
    expect(result).toEqual({
      outcome: "warn",
      rationale:
        "Coverage: not evaluated: this run covers the 2 test file(s) a change affects, so the package-wide aggregate would say nothing about the package; a full run checks it. Run `internal-package-contract --scope full` to check it.",
    })
  })

  it("is not fooled by a scope that says the run was full", async () => {
    writeSummary({
      lines: { pct: 10 },
      statements: { pct: 10 },
      functions: { pct: 10 },
      branches: { pct: 10 },
    })
    const result = await COVERAGE_CHECK.policy(
      makeScopedContext(makeResult(), {
        schemaVersion: 1,
        scope: "full",
        reason: "r",
        changedFiles: [],
        tests: ["test/a.test.ts"],
        sources: [],
        mutate: [],
      }),
    )
    expect(result.outcome).toBe("fail")
  })
})
