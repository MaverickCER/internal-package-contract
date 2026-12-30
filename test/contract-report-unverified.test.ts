// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { describe, expect, it } from "vitest"
import * as contractReport from "../scripts/contract-report.mjs"
import { buildReport, classifyResult, renderMarkdown } from "../scripts/contract-report.mjs"
import { renderJunit } from "../scripts/contract-junit.mjs"
import { renderSarif } from "../scripts/contract-sarif.mjs"
import { compare } from "../scripts/verify-consumers/run.mjs"

// The marker is written out here rather than imported, so on code without it each test fails on its own claim.
const MARKER = "Not verified ("
const NOT_VERIFIED = {
  outcome: "warn",
  rationale: `${MARKER}registry-unreachable): SiblingRanges: data-cap was not checked.`,
}

const report = (strict: boolean) =>
  buildReport({
    results: { Lint: { outcome: "pass", rationale: "ok" }, SiblingRanges: NOT_VERIFIED },
    evidenceChecks: {},
    skipped: [],
    strict,
    generatedAt: "2026-12-24T00:00:00.000Z",
  })

describe('the "not verified" class', () => {
  it("is led by the exported marker", () => {
    expect((contractReport as Record<string, unknown>)["NOT_VERIFIED"]).toBe(MARKER)
  })

  it("is its own class, not a warning, a pass or a not-evaluated result", () => {
    expect(classifyResult(NOT_VERIFIED)).toBe("unverified")
  })

  it("is counted on its own in report.json and never fails the run, under --strict included", () => {
    for (const strict of [false, true]) {
      const built = report(strict)
      expect(built.counts).toMatchObject({ pass: 1, warn: 0, unverified: 1 })
      expect(built.checks.find((check) => check.id === "SiblingRanges")?.class).toBe("unverified")
      expect(built.passed).toBe(true)
    }
  })

  it("has its own row and section in the Markdown summary", () => {
    const markdown = renderMarkdown(report(false))
    expect(markdown).toContain("| NOT VERIFIED | 1 |")
    expect(markdown).toContain(
      "### NOT VERIFIED\n\n- **SiblingRanges**: Not verified (registry-unreachable)",
    )
  })

  it("is a skipped test case in JUnit, under --strict too, and no SARIF result", () => {
    for (const strict of [false, true]) {
      const xml = renderJunit(report(strict), { title: "T" })
      expect(xml).toMatch(/<testcase [^>]*name="SiblingRanges"[^>]*>\s*<skipped/u)
      expect(xml).toContain('failures="0"')
    }
    const rendered: unknown = renderSarif(report(false), { toolVersion: "0.0.0" })
    const sarif = (typeof rendered === "string" ? JSON.parse(rendered) : rendered) as {
      runs: { results: { ruleId: string }[] }[]
    }
    expect(sarif.runs[0]?.results.map((result) => result.ruleId)).not.toContain("SiblingRanges")
  })

  it("ranks like a not-evaluated result in verify-consumers, so a pass that becomes one is named", () => {
    const before = new Map([["SiblingRanges", { outcome: "pass", rationale: "ok" }]])
    const after = new Map([["SiblingRanges", NOT_VERIFIED]])
    expect(compare(before, after).regressions.map((change) => change.id)).toEqual(["SiblingRanges"])
  })
})
