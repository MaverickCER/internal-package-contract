import { readFileSync } from "node:fs"
import path from "node:path"
import Ajv from "ajv-draft-04"
import addFormats from "ajv-formats"
import { describe, expect, it } from "vitest"
import { buildReport } from "../scripts/contract-report.mjs"
import { renderSarif, getLocationsIn, SARIF_VERSION } from "../scripts/contract-sarif.mjs"

/** The first item, failing the test when there is none, so a typed index needs no assertion. */
function getFirst<T>(items: readonly T[]): T {
  const [item] = items
  if (item === undefined)
    throw new Error("Expected at least one item; the SARIF log has none here.")
  return item
}

// The official schema, vendored byte for byte under template/standards (its source URL and SHA-256 are in that
// folder's README). A copy carried into a package lands in test/fixtures/standards.
const SCHEMA = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dirname, "../template/standards/sarif-schema-2.1.0.json"),
    "utf8",
  ),
)
const AJV = new Ajv({ allErrors: true, strict: false })
addFormats(AJV)
const VALIDATE = AJV.compile(SCHEMA)

function report(
  results: Record<string, { outcome: string; rationale: string }>,
  extra: { skipped?: string[]; advisory?: string[]; strict?: boolean } = {},
) {
  return buildReport({
    results,
    evidenceChecks: {},
    skipped: extra.skipped ?? [],
    strict: extra.strict ?? false,
    generatedAt: "2026-01-02T03:04:05.000Z",
    ...(extra.advisory ? { advisory: extra.advisory } : {}),
  })
}

const getInvalid = () => JSON.stringify(VALIDATE.errors, null, 2)

describe("renderSarif()", () => {
  it("is a valid SARIF 2.1.0 log for a failing run", () => {
    const log = renderSarif(
      report({
        Lint: { outcome: "fail", rationale: "Lint: 2 errors\nsrc/a.ts:12:3 no-unused-vars" },
        Tests: { outcome: "pass", rationale: "ok" },
      }),
      { toolVersion: "0.22.0" },
    )
    expect(VALIDATE(log), getInvalid()).toBe(true)
    expect(log.version).toBe(SARIF_VERSION)
    expect(log.version).toBe("2.1.0")
  })

  it("is valid when nothing failed, with a run and no results", () => {
    const log = renderSarif(report({ Lint: { outcome: "pass", rationale: "ok" } }), {
      toolVersion: "0.22.0",
    })
    expect(VALIDATE(log), getInvalid()).toBe(true)
    expect(log.runs).toHaveLength(1)
    expect(getFirst(log.runs).results).toEqual([])
    expect(getFirst(log.runs).tool.driver.rules).toEqual([])
  })

  it("maps each failing or degraded check to one error result named for the check", () => {
    const log = renderSarif(
      report(
        {
          Lint: { outcome: "fail", rationale: "Lint: 2 errors\nmore detail" },
          Docs: { outcome: "warn", rationale: "Docs: a real but non-blocking finding" },
          Env: {
            outcome: "warn",
            rationale: "Not evaluated (no exception recorded for Env). Record one.",
          },
          Chrome: {
            outcome: "warn",
            rationale: "Not evaluated (accepted by environment:Chrome:ci)",
          },
          Tests: { outcome: "pass", rationale: "ok" },
        },
        { skipped: ["SecuritySocket"] },
      ),
      { toolVersion: "0.22.0" },
    )
    const results = getFirst(log.runs).results
    expect(results.map((r: { ruleId: string }) => r.ruleId)).toEqual(["Lint", "Docs", "Env"])
    for (const result of results) expect(result.level).toBe("error")
    expect(getFirst(results).message.text).toBe("Lint: 2 errors")
    expect(getFirst(log.runs).tool.driver.rules.map((r: { id: string }) => r.id)).toEqual([
      "Lint",
      "Docs",
      "Env",
    ])
    expect(getFirst(results).ruleIndex).toBe(0)
    expect(VALIDATE(log), getInvalid()).toBe(true)
  })

  it("records the tool, the run's outcome and when it finished", () => {
    const log = renderSarif(report({ Lint: { outcome: "fail", rationale: "x" } }), {
      toolVersion: "0.22.0",
    })
    const run = getFirst(log.runs)
    expect(run.tool.driver.name).toBe("internal-package-contract")
    expect(run.tool.driver.version).toBe("0.22.0")
    expect(run.invocations).toEqual([
      { executionSuccessful: false, endTimeUtc: "2026-01-02T03:04:05.000Z" },
    ])
  })

  it("marks an advisory failure and keeps the check's class", () => {
    const log = renderSarif(
      report({ Lint: { outcome: "fail", rationale: "x" } }, { advisory: ["Lint"] }),
      { toolVersion: "0.22.0" },
    )
    expect(getFirst(getFirst(log.runs).results).properties).toEqual({
      class: "fail",
      advisory: true,
    })
  })

  it("names the check in its rule, and marks a failure that is not advisory as such", () => {
    const { runs } = renderSarif(
      report({ Lint: { outcome: "fail", rationale: "x" } }, { advisory: ["Tests"] }),
      { toolVersion: "0.22.0" },
    )
    const run = getFirst(runs)
    expect(run.tool.driver.rules).toEqual([
      {
        id: "Lint",
        name: "Lint",
        shortDescription: { text: "The Lint check of the contract." },
      },
    ])
    expect(getFirst(run.results).properties).toEqual({ class: "fail", advisory: false })
  })

  it("gives a result a message when the rationale is only spaces, and keeps the spaces of any other", () => {
    const getText = (rationale: string) =>
      getFirst(
        getFirst(
          renderSarif(report({ Lint: { outcome: "fail", rationale } }), { toolVersion: "0.22.0" })
            .runs,
        ).results,
      ).message.text
    expect(getText("  \nmore")).toBe("Lint failed. See the contract report for why.")
    expect(getText(" x \nmore")).toBe(" x ")
  })

  it("gives a result a message even when the rationale is blank", () => {
    const log = renderSarif(report({ Lint: { outcome: "fail", rationale: "" } }), {
      toolVersion: "0.22.0",
    })
    expect(getFirst(getFirst(log.runs).results).message.text).toBe(
      "Lint failed. See the contract report for why.",
    )
    expect(VALIDATE(log), getInvalid()).toBe(true)
  })

  it("adds a location for each path:line the rationale names", () => {
    const log = renderSarif(
      report({
        Lint: {
          outcome: "fail",
          rationale:
            "Lint: errors\nsrc/a.ts:12:3 first\nsrc/a.ts:12:3 again\n./docs/guide.md:7 second\nhttps://example.com:443/x",
        },
      }),
      { toolVersion: "0.22.0" },
    )
    const result = getFirst(getFirst(log.runs).results)
    expect(result.locations).toStrictEqual([
      {
        physicalLocation: {
          artifactLocation: { uri: "src/a.ts", uriBaseId: "%SRCROOT%" },
          region: { startLine: 12, startColumn: 3 },
        },
      },
      {
        physicalLocation: {
          artifactLocation: { uri: "docs/guide.md", uriBaseId: "%SRCROOT%" },
          region: { startLine: 7 },
        },
      },
    ])
    expect(VALIDATE(log), getInvalid()).toBe(true)
  })

  it("splits a check that names more than 100 places into results of 100, so GitHub shows every one", () => {
    const rationale = `Lint: 250 errors\n${Array.from({ length: 250 }, (_, i) => `src/f${String(i)}.ts:1`).join("\n")}`
    const log = renderSarif(report({ Lint: { outcome: "fail", rationale } }), {
      toolVersion: "0.22.0",
    })
    const results = getFirst(log.runs).results
    expect(results.map((r) => r.locations?.length)).toEqual([100, 100, 50])
    expect(results.map((r: { message: { text: string } }) => r.message.text)).toEqual([
      "Lint: 250 errors (places 1-100 of 250)",
      "Lint: 250 errors (places 101-200 of 250)",
      "Lint: 250 errors (places 201-250 of 250)",
    ])
    const uris = results.flatMap((r) =>
      (r.locations ?? []).map((l) => l.physicalLocation.artifactLocation.uri),
    )
    expect(uris).toEqual(Array.from({ length: 250 }, (_, i) => `src/f${String(i)}.ts`))
    for (const result of results) expect(result).toMatchObject({ ruleId: "Lint", ruleIndex: 0 })
    expect(VALIDATE(log), getInvalid()).toBe(true)
  })

  it("keeps one result, with no place count, for exactly 100 places", () => {
    const rationale = `Lint: 100 errors\n${Array.from({ length: 100 }, (_, i) => `src/f${String(i)}.ts:1`).join("\n")}`
    const results = getFirst(
      renderSarif(report({ Lint: { outcome: "fail", rationale } }), { toolVersion: "0.22.0" }).runs,
    ).results
    expect(results).toHaveLength(1)
    expect(getFirst(results).message.text).toBe("Lint: 100 errors")
    expect(getFirst(results).locations).toHaveLength(100)
  })

  it("omits locations when the rationale names none", () => {
    const log = renderSarif(report({ Lint: { outcome: "fail", rationale: "no place here" } }), {
      toolVersion: "0.22.0",
    })
    expect(getFirst(getFirst(log.runs).results)).not.toHaveProperty("locations")
  })
})

describe("getLocationsIn()", () => {
  it("reads path:line and path:line:column, relative to the repository", () => {
    expect(getLocationsIn("see src/x.mjs:3 and scripts/y.ts:40:9.")).toEqual([
      { uri: "src/x.mjs", line: 3 },
      { uri: "scripts/y.ts", line: 40, column: 9 },
    ])
  })

  it("ignores hosts and ports, times, absolute paths, parent paths and line zero", () => {
    expect(
      getLocationsIn("localhost:3000 example.com:443 at 10:30 /etc/a.ts:4 ../a.ts:4 b.ts:0"),
    ).toEqual([])
  })

  it("reads a word of up to 300 characters, and drops any run of punctuation after a place", () => {
    const getFile = (length: number) => `${"a".repeat(length - ".ts:1".length)}.ts`
    expect(getLocationsIn(`${getFile(300)}:1`)).toEqual([{ uri: getFile(300), line: 1 }])
    expect(getLocationsIn(`${getFile(301)}:1`)).toEqual([])
    expect(getLocationsIn("see a.ts:3...")).toEqual([{ uri: "a.ts", line: 3 }])
  })

  it("ignores column zero, and keeps the same line at two columns and with none", () => {
    expect(getLocationsIn("a.ts:3:0 a.ts:3:1 a.ts:3:2 a.ts:3 ./a.ts:3 a.ts:3:1")).toEqual([
      { uri: "a.ts", line: 3, column: 1 },
      { uri: "a.ts", line: 3, column: 2 },
      { uri: "a.ts", line: 3 },
    ])
  })

  it("keeps every distinct place, however many there are", () => {
    const text = Array.from({ length: 1500 }, (_, i) => `f${String(i)}.ts:1`).join(" ")
    const places = getLocationsIn(text)
    expect(places).toHaveLength(1500)
    expect(places.at(-1)).toEqual({ uri: "f1499.ts", line: 1 })
  })
})
