import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBenchmarkGuidesCheck } from "../checks/benchmark-guides.js"
import { listDevOnlyFindings, createSecurityDevDepsCheck } from "../checks/security-dev-deps.js"
import { PACKAGE_ROOT } from "../checks/shared.js"
import { makeContext, makeJsonParseFailure, makeJsonResult, makeResult } from "./support.js"

describe("listDevOnlyFindings()", () => {
  // The audit report type the function takes, read from its signature so the fixture follows it.
  type AuditReport = Parameters<typeof listDevOnlyFindings>[0]
  const getVulns = (entries: NonNullable<AuditReport["vulnerabilities"]>): AuditReport => ({
    vulnerabilities: entries,
  })

  it("lists what is in the whole tree and not in the shipped one", () => {
    expect(
      listDevOnlyFindings(
        getVulns({
          a: { severity: "high", range: "<1" },
          b: { severity: "low", range: "<2" },
          c: { severity: "critical", range: "*" },
        }),
        getVulns({ b: { severity: "low", range: "<2" } }),
      ),
    ).toEqual([
      { name: "c", severity: "critical", range: "*" },
      { name: "a", severity: "high", range: "<1" },
    ])
  })

  it("orders by severity, most severe first, then by name", () => {
    const getNames = (all: NonNullable<AuditReport["vulnerabilities"]>) =>
      listDevOnlyFindings(getVulns(all), {}).map((f) => f.name)
    expect(
      getNames({
        e: { severity: "info" },
        d: { severity: "low" },
        c: { severity: "moderate" },
        b: { severity: "high" },
        a: { severity: "critical" },
      }),
    ).toEqual(["a", "b", "c", "d", "e"])
    expect(
      getNames({ z: { severity: "high" }, m: { severity: "high" }, a: { severity: "high" } }),
    ).toEqual(["a", "m", "z"])
    expect(
      getNames({ a: { severity: "weird" }, z: { severity: "info" }, b: { severity: "low" } }),
    ).toEqual(["b", "z", "a"])
    expect(
      getNames({
        a: { severity: "weird" },
        z: { severity: "critical" },
        y: { severity: "high" },
        x: { severity: "moderate" },
      }),
    ).toEqual(["z", "y", "x", "a"])
    expect(
      getNames({ b: { severity: "low" }, a: { severity: "low" }, c: { severity: "critical" } }),
    ).toEqual(["c", "a", "b"])
  })

  it("puts an unknown or unrecognised severity after every known one, naming it unknown when it is not a string", () => {
    const found = listDevOnlyFindings(
      getVulns({
        n: { severity: "weird" },
        u: {},
        i: { severity: "info" },
        // @ts-expect-error: npm audit's JSON can hold any value; a severity that is not a string is named unknown
        k: { severity: 5 },
        a: { severity: "critical" },
      }),
      {},
    )
    expect(found.map((f) => f.name)).toEqual(["a", "i", "k", "n", "u"])
    expect(found.map((f) => f.severity)).toEqual([
      "critical",
      "info",
      "unknown",
      "weird",
      "unknown",
    ])
    expect(
      listDevOnlyFindings(
        // @ts-expect-error: npm audit's JSON can hold any value; a range that is not a string is read as missing
        getVulns({ a: { severity: "high", range: 3 }, b: { severity: "high" } }),
        {},
      ).map((f) => f.range),
    ).toEqual(["unknown", "unknown"])
  })

  it("is empty when either report has nothing", () => {
    expect(listDevOnlyFindings({}, {})).toEqual([])
    expect(listDevOnlyFindings({}, getVulns({ a: {} }))).toEqual([])
    expect(listDevOnlyFindings(getVulns({ a: { severity: "low", range: "x" } }), {})).toEqual([
      { name: "a", severity: "low", range: "x" },
    ])
  })
})

describe("createSecurityDevDepsCheck()", () => {
  // The policy keeps first-seen days in the working directory, so each test gets its own.
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-dev-deps-exact-"))
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(cwd, { recursive: true, force: true })
  })
  const getPolicy = (result: ReturnType<typeof makeResult>) =>
    createSecurityDevDepsCheck({ getNow: () => new Date("2027-01-10T00:00:00Z") }).policy(
      makeContext(result),
    )
  const report = (
    all: Record<string, { severity: string; range: string }>,
    production: Record<string, unknown> = {},
  ) =>
    makeJsonResult({
      ok: true,
      all: { vulnerabilities: all },
      production: { vulnerabilities: production },
    })

  it("runs the audit script and reads its JSON", () => {
    const check = createSecurityDevDepsCheck()
    expect(check.run).toEqual(["node", path.join(PACKAGE_ROOT, "scripts", "audit-dev-deps.mjs")])
    expect(check.output).toEqual({ format: "json" })
  })

  it("fails when the audit did not run to completion", async () => {
    expect(await getPolicy(makeResult({ status: "timed_out" }))).toEqual({
      outcome: "fail",
      rationale: "npm audit did not run to completion (status: timed_out).",
    })
    expect(
      await getPolicy(
        makeResult({ status: "spawn_error", spawnError: "gone", spawnErrorCode: "ENOENT" }),
      ),
    ).toEqual({
      outcome: "fail",
      rationale: "npm audit could not be spawned (ENOENT): gone. Is it installed?",
    })
  })

  it("fails when its output is not the envelope, or says it failed", async () => {
    expect(await getPolicy(makeJsonParseFailure("bad", { stdout: "text" }))).toEqual({
      outcome: "fail",
      rationale:
        "Dev dependency audit: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\ntext",
    })
    expect(await getPolicy(makeJsonResult({ ok: false, error: "registry down" }))).toEqual({
      outcome: "fail",
      rationale:
        "Dev dependency audit: registry down Run `npm audit` by hand and fix what it prints.",
    })
  })

  it("passes when nothing is reachable only through development dependencies", async () => {
    expect(await getPolicy(report({ a: { severity: "high", range: "<1" } }, { a: {} }))).toEqual({
      outcome: "pass",
      rationale:
        "Dev dependency audit: no advisory is reachable only through development dependencies.",
    })
    expect(await getPolicy(report({}))).toMatchObject({ outcome: "pass" })
  })

  it("passes, listing each advisory with its due day, when none is critical or past its frame", async () => {
    expect(
      await getPolicy(
        report({ a: { severity: "high", range: "<1" }, b: { severity: "low", range: "<2" } }),
      ),
    ).toEqual({
      outcome: "pass",
      rationale: [
        "Dev dependency audit: 2 development-only advisory(ies), each inside its remediation time frame in SECURITY.md: .repo-contract/dev-advisories.json was updated; commit it, so the days hold in CI.",
        "- a [high] (CWE-1395) <1: first seen 2027-01-10, due by 2027-01-24",
        "- b [low] (CWE-1395) <2: first seen 2027-01-10, due by 2027-04-10",
      ].join("\n"),
    })
  })

  it("lists every advisory, however many there are", async () => {
    const getMany = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `p${String(i).padStart(2, "0")}`,
          { severity: "low", range: "*" },
        ]),
      )
    const result = await getPolicy(report(getMany(90)))
    expect(result.rationale?.split("\n")).toHaveLength(91)
    const unlisted = Object.keys(getMany(90)).filter(
      (name) => result.rationale?.includes(`- ${name} [low]`) !== true,
    )
    expect(unlisted, "each advisory has its own line").toEqual([])
    expect(result.rationale).not.toContain("more.")
  })

  it("fails on a critical advisory, naming it and counting the lower ones", async () => {
    const onlyCritical = await getPolicy(
      report({ a: { severity: "critical", range: "*" }, b: { severity: "critical", range: "<3" } }),
    )
    expect(onlyCritical).toEqual({
      outcome: "fail",
      rationale: [
        "Dev dependency audit: 2 critical advisory(ies) in development tooling that runs in CI; update the dependency or pin a fixed version with an `overrides` entry:",
        "- a [critical] (CWE-1395) *",
        "- b [critical] (CWE-1395) <3",
      ].join("\n"),
    })
    const mixed = await getPolicy(
      report({
        a: { severity: "critical", range: "*" },
        b: { severity: "high", range: "<1" },
        c: { severity: "low", range: "<2" },
      }),
    )
    expect(mixed.outcome).toBe("fail")
    expect(mixed.rationale?.split("\n")).toEqual([
      "Dev dependency audit: 1 critical advisory(ies) in development tooling that runs in CI; update the dependency or pin a fixed version with an `overrides` entry:",
      "- a [critical] (CWE-1395) *",
      "Plus 2 lower-severity advisory(ies).",
    ])
  })
})

describe("createBenchmarkGuidesCheck()", () => {
  const getPolicy = (value: unknown) =>
    createBenchmarkGuidesCheck().policy(makeContext(makeJsonResult(value)))

  it("runs the guides script in check mode and reads its JSON", () => {
    const check = createBenchmarkGuidesCheck()
    expect(check.run).toEqual([
      "node",
      path.join(PACKAGE_ROOT, "scripts", "benchmark-guides.mjs"),
      "--check",
    ])
    expect(check.output).toEqual({ format: "json" })
  })

  it("passes when there is no benchmarks folder, or both copies match", async () => {
    expect(await getPolicy({ ok: true, applicable: false, missing: [], differing: [] })).toEqual({
      outcome: "pass",
      rationale: "Benchmark guides: no benchmarks/ directory.",
    })
    expect(await getPolicy({ ok: true, applicable: true, missing: [], differing: [] })).toEqual({
      outcome: "pass",
      rationale: "Benchmark guides: both copies are identical to the canonical ones.",
    })
  })

  it("fails naming each guide that is missing or differs, and how to fix it", async () => {
    const getLines = (missing: string[], differing: string[]) =>
      getPolicy({ ok: true, applicable: true, missing, differing })
    expect(await getLines(["A.md"], ["B.md"])).toEqual({
      outcome: "fail",
      rationale: [
        "Benchmark guides: the copies in benchmarks/ differ from the canonical ones this package ships.",
        "- A.md is missing",
        "- B.md differs",
        "Run `npx internal-package-contract sync-benchmark-guides` and commit the result.",
      ].join("\n"),
    })
    expect((await getLines(["A.md"], [])).outcome).toBe("fail")
    expect((await getLines([], ["B.md"])).outcome).toBe("fail")
  })

  it("fails when the script's output is unusable", async () => {
    expect(
      await createBenchmarkGuidesCheck().policy(
        makeContext(makeJsonParseFailure("bad", { stdout: "x" })),
      ),
    ).toEqual({
      outcome: "fail",
      rationale:
        "Benchmark guides: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nx",
    })
    expect(
      await createBenchmarkGuidesCheck().policy(makeContext(makeResult({ status: "timed_out" }))),
    ).toEqual({
      outcome: "fail",
      rationale: "node did not run to completion (status: timed_out).",
    })
  })
})
