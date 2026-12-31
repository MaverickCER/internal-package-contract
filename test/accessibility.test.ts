import { describe, expect, it } from "vitest"
import { ACCESSIBILITY_CHECK, TYPEDOC_PLUGIN_HINT } from "../checks/accessibility.js"
import { makeContext, makeJsonResult, makeResult, getUnexcepted } from "./support.js"

function makeFindingsResult(findings: readonly Record<string, unknown>[], pagesScanned = 1) {
  return makeJsonResult({ ok: true, value: findings, pagesScanned })
}

describe("accessibility", () => {
  it("fails when pa11y terminated abnormally, naming pa11y (not a blank tool name) in the rationale", async () => {
    const result = await ACCESSIBILITY_CHECK.policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: "pa11y did not run to completion (status: timed_out).",
    })
  })

  it("fails, appending printed output, when the scan script's own output could not be parsed as JSON", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeResult({
          output: { format: "json", success: false, error: "bad" },
          stdout: "raw pa11y output",
        }),
      ),
    )
    expect(await result).toEqual({
      outcome: "fail",
      rationale:
        "Accessibility: pa11y output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nraw pa11y output",
    })
  })

  it("fails when the scan script itself reported an unrecognized ok: false error", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeJsonResult({ ok: false, error: "docs/api/ exists but its landing page does not" }),
      ),
    )
    expect(await result).toEqual({
      outcome: "fail",
      rationale:
        "Accessibility: pa11y could not be evaluated: docs/api/ exists but its landing page does not Fix that cause, then run `internal-package-contract --checks Accessibility`.",
    })
  })

  it("warns (not fails) when no system Chrome/Chromium executable was found", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: false,
          error:
            "no system Chrome/Chromium executable found. Install one, or set PUPPETEER_EXECUTABLE_PATH.",
        }),
      ),
    )
    expect(await result).toEqual({
      outcome: "warn",
      rationale: getUnexcepted(
        "environment:Accessibility:no-chrome",
        "Accessibility: no system Chrome/Chromium executable found. Install one, or set PUPPETEER_EXECUTABLE_PATH.",
      ),
    })
  })

  it("passes with 0 findings across a real scan of N pages", async () => {
    const result = ACCESSIBILITY_CHECK.policy(makeContext(makeFindingsResult([], 2)))
    expect(await result).toEqual({
      outcome: "pass",
      rationale:
        "Accessibility: pa11y reported 0 WCAG2AA issues across the scanned pages (0 finding(s) total, all informational).",
    })
  })

  it("says how many results axe itself marked as needing manual review were set aside when it passes", async () => {
    const result = await ACCESSIBILITY_CHECK.policy(
      makeContext(makeJsonResult({ ok: true, value: [], pagesScanned: 2, needsReview: 3 })),
    )
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      "3 axe result(s) that axe itself marks as needing manual review",
    )
  })

  it("says how many TypeDoc navigation nested-interactive results were set aside", async () => {
    const result = await ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeJsonResult({ ok: true, value: [], pagesScanned: 1, typedocNavNestedInteractive: 6 }),
      ),
    )
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      "6 nested-interactive result(s) in TypeDoc's generated navigation tree",
    )
  })

  it("says how many HTML_CodeSniffer prototype-named duplicate-id false positives were set aside", async () => {
    const result = await ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          value: [],
          pagesScanned: 1,
          htmlcsPrototypeIdFalsePositives: 2,
        }),
      ),
    )
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain("2 HTML_CodeSniffer duplicate-id result(s)")
  })

  it("names the TypeDoc plugin list when the search box is unlabelled, and only then", async () => {
    const error = { type: "error", message: "m", context: null, page: "docs/api/index.html" }
    const search = await ACCESSIBILITY_CHECK.policy(
      makeContext(makeFindingsResult([{ ...error, code: "F68", selector: "#tsd-search-input" }])),
    )
    expect(search.outcome).toBe("fail")
    expect(search.rationale.endsWith(`\n${TYPEDOC_PLUGIN_HINT}`)).toBe(true)
    const mixed = await ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeFindingsResult([
          { ...error, code: "F68", selector: "#name" },
          { ...error, code: "F68", selector: "#tsd-search-input" },
        ]),
      ),
    )
    expect(mixed.rationale.endsWith(`\n${TYPEDOC_PLUGIN_HINT}`)).toBe(true)
    const other = await ACCESSIBILITY_CHECK.policy(
      makeContext(makeFindingsResult([{ ...error, code: "F68", selector: "#name" }])),
    )
    expect(other.outcome).toBe("fail")
    expect(other.rationale).not.toContain(TYPEDOC_PLUGIN_HINT)
  })

  it("warns (not vacuously passes) when no built docs site existed to scan", async () => {
    const result = ACCESSIBILITY_CHECK.policy(makeContext(makeFindingsResult([], 0)))
    expect(await result).toEqual({
      outcome: "warn",
      rationale: getUnexcepted(
        "environment:Accessibility:no-site",
        "Accessibility: no built docs site found to scan (looked for docs/index.html, docs/api/index.html).",
      ),
    })
  })

  it("passes, noting the total, when every finding is informational (notice)", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeFindingsResult([
          { code: "c1", type: "notice", message: "m", context: null, selector: "s", page: "p" },
        ]),
      ),
    )
    expect(await result).toEqual({
      outcome: "pass",
      rationale:
        "Accessibility: pa11y reported 0 WCAG2AA issues across the scanned pages (1 finding(s) total, all informational).",
    })
  })

  it("warns (not fails) on a warning-type finding, dropping notices from the rationale", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeFindingsResult([
          {
            code: "c1",
            type: "warning",
            message: "contrast too low",
            context: null,
            selector: "h1",
            page: "docs/index.html",
          },
          {
            code: "c2",
            type: "notice",
            message: "ignored",
            context: null,
            selector: "p",
            page: "docs/index.html",
          },
        ]),
      ),
    )
    expect(await result).toEqual({
      outcome: "warn",
      rationale: [
        "Accessibility: pa11y reported 0 errors, but 1 warning(s). Fix each one the page allows:",
        "- docs/index.html at h1 [c1]: contrast too low",
      ].join("\n"),
    })
  })

  it("fails, formatting each error and never surfacing a coexisting warning line", async () => {
    const result = ACCESSIBILITY_CHECK.policy(
      makeContext(
        makeFindingsResult([
          {
            code: "c1",
            type: "error",
            message: "missing alt text",
            context: null,
            selector: "img",
            page: "docs/index.html",
          },
          {
            code: "c2",
            type: "warning",
            message: "ignored",
            context: null,
            selector: "p",
            page: "docs/index.html",
          },
        ]),
      ),
    )
    expect(await result).toEqual({
      outcome: "fail",
      rationale: [
        "Accessibility: pa11y reported 1 WCAG2AA error(s) across the scanned pages. Fix each one:",
        "- docs/index.html at img [c1]: missing alt text",
      ].join("\n"),
    })
  })
})
