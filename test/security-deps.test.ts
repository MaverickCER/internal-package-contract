import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createSecurityDepsStub,
  deriveSecurityDepsExceptionId,
  evaluateFinding,
  evaluateTimeFrame,
  normalizeFindings,
  REMEDIATION_DAYS,
  computeRemediationDue,
  SECURITY_DEPS_EXCEPTION_SCHEMA,
  createSecurityDepsCheck,
} from "../checks/security-deps.js"
import { makeContext, makeJsonResult, makeResult, BLANK_V2, COMPLETE_V2 } from "./support.js"

const TODAY = new Date().toISOString().slice(0, 10)

/** What npm 11 prints with `--json`, and exit code 1, when the registry does not answer. */
const UNREACHABLE = {
  message:
    "request to https://registry.npmjs.org/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED",
  error: { summary: "", detail: "" },
}

function deriveId(finding: { readonly package: string; readonly range: string }): string {
  return `security-deps:${finding.package}@${finding.range}`
}

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-security-deps-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

function getRegistryPath(): string {
  return path.join(process.cwd(), ".repo-contract/exceptions/security-deps.json")
}

function writeRegistry(exceptions: readonly unknown[]): void {
  mkdirSync(path.dirname(getRegistryPath()), { recursive: true })
  writeFileSync(getRegistryPath(), JSON.stringify({ exceptions }), "utf8")
}

function readRegistry(): { exceptions: readonly Record<string, unknown>[] } {
  return JSON.parse(readFileSync(getRegistryPath(), "utf8"))
}

function auditResult(vulnerabilities: Record<string, { severity: string; range?: string }>) {
  return makeJsonResult({ auditReportVersion: 2, vulnerabilities })
}

function completeRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = {
    id: deriveId({ package: "vitest", range: "3.0.0 - 3.2.7" }),
    version: 1,
    justification: "Coverage-instrumentation-only vulnerability; no consumer code path reaches it.",
    alternatives: "None: a major bump is not yet verified against this package's own config.",
    remediation: "Revisit when vitest ships a patched release in the current major line.",
    method: "independent-human-review",
    exceptionType: "accepted-risk",
    package: "vitest",
    range: "3.0.0 - 3.2.7",
    severity: "moderate",
    // Published today, so the record is inside every time frame.
    published: TODAY,
  }
  return { ...base, ...overrides }
}

describe("createSecurityDepsCheck(): critical is never waivable", () => {
  for (const severity of ["critical"] as const) {
    it(`forbids a ${severity} runtime advisory even with a complete exception record`, async () => {
      writeRegistry([
        completeRecord({
          id: deriveId({ package: "vitest", range: "<4" }),
          range: "<4",
          severity,
          ...COMPLETE_V2,
          version: 2,
        }),
      ])
      const result = await createSecurityDepsCheck().policy(
        makeContext(auditResult({ vitest: { severity, range: "<4" } })),
      )
      expect(result.outcome).toBe("fail")
      expect(result.rationale).toContain(`[${severity}]`)
    })
  }

  it("still lets a high severity (no patched release yet is common) through a complete record", async () => {
    writeRegistry([
      completeRecord({
        id: deriveId({ package: "vitest", range: "<4" }),
        range: "<4",
        severity: "high",
      }),
    ])
    const result = await createSecurityDepsCheck().policy(
      makeContext(auditResult({ vitest: { severity: "high", range: "<4" } })),
    )
    expect(result.outcome).toBe("pass")
  })

  it("still lets a lower severity through a complete record", async () => {
    writeRegistry([
      completeRecord({
        id: deriveId({ package: "vitest", range: "<4" }),
        range: "<4",
        severity: "moderate",
      }),
    ])
    const result = await createSecurityDepsCheck().policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "<4" } })),
    )
    expect(result.outcome).toBe("pass")
  })
})

describe("createSecurityDepsCheck()", () => {
  it("fails with the exact tool-labeled rationale when npm audit terminated abnormally", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result).toEqual({
      outcome: "fail",
      rationale: "npm audit did not run to completion (status: timed_out).",
    })
  })

  it("fails when npm audit's own output field is entirely absent, without throwing", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(makeResult({ status: "completed" })))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "npm audit output could not be parsed as JSON. Run `npm audit --omit=dev --json` to see what it printed; an npm older than 7 or a registry that does not support audits is the usual cause.",
    })
  })

  it("fails when npm audit's own output could not be parsed as JSON", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(makeResult({ output: { format: "json", success: false, error: "bad" } })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "npm audit output could not be parsed as JSON. Run `npm audit --omit=dev --json` to see what it printed; an npm older than 7 or a registry that does not support audits is the usual cause.",
    })
  })

  it("fails when npm audit produced non-object JSON", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(makeJsonResult(null)))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "`npm audit --omit=dev --offline=false --json` printed JSON that is not a version 2 audit report, the form npm 7 and later print. Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again.",
    })
  })

  it("fails when npm could not reach the registry, and leaves the registry of records alone", async () => {
    const complete = completeRecord()
    writeRegistry([complete])
    const check = createSecurityDepsCheck()
    expect(await check.policy(makeContext(makeJsonResult(UNREACHABLE)))).toEqual({
      outcome: "fail",
      rationale:
        "`npm audit --omit=dev --offline=false --json` could not check the dependencies: request to https://registry.npmjs.org/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED. Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again.",
    })
    expect(readRegistry()).toEqual({ exceptions: [complete] })
  })

  it("passes with zero vulnerabilities and leaves an empty registry alone", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(auditResult({})))
    expect(result).toEqual({
      outcome: "pass",
      rationale: "0 npm audit finding(s) evaluated: all permitted by a complete exception record.",
    })
  })

  it("fails and scaffolds a blank stub for a new, unmatched finding, never silently accepted", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "exception incomplete (missing: justification, alternatives, remediation, method, exceptionType, ruleBroken, attempted, constraint, whyPreferable, residualRisk, revisitWhen)",
    )

    const written = readRegistry().exceptions
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      id: deriveId({ package: "vitest", range: "3.0.0 - 3.2.7" }),
      justification: "",
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate",
    })
  })

  it("passes a finding with a complete, matching exception record; the raw evidence is never stripped, only evaluated", async () => {
    writeRegistry([completeRecord()])
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } })),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: "1 npm audit finding(s) evaluated: all permitted by a complete exception record.",
    })
  })

  it("fails an incomplete exception record, listing exactly which fields are missing", async () => {
    writeRegistry([completeRecord({ alternatives: "", remediation: "" })])
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("exception incomplete (missing: alternatives, remediation)")
  })

  it("forbids a critical-severity finding outright, even with a complete record", async () => {
    writeRegistry([completeRecord({ severity: "critical" })])
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "critical", range: "3.0.0 - 3.2.7" } })),
    )
    expect(result.outcome).toBe("fail")
  })

  it("reports a stale record that matches no current finding", async () => {
    writeRegistry([completeRecord()])
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(auditResult({})))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("npm audit no longer reports this vulnerability")
  })

  it("treats a version-range change as a genuinely new finding, combining the exact offender/stale counts and text", async () => {
    writeRegistry([completeRecord()])
    const check = createSecurityDepsCheck()
    // Same package, but a new advisory / different range: the old record must not silently
    // cover it.
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "4.0.0" } })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "2 npm audit finding(s) or stale record(s) need attention. Fix or record each one:",
        "- security-deps:vitest@4.0.0 [moderate] (CWE-1395): exception incomplete (missing: justification, alternatives, remediation, method, exceptionType, ruleBroken, attempted, constraint, whyPreferable, residualRisk, revisitWhen); fill these in its record in .repo-contract/exceptions/security-deps.json",
        '- Stale exception in .repo-contract/exceptions/security-deps.json: "security-deps:vitest@3.0.0 - 3.2.7"; npm audit no longer reports this vulnerability; delete this entry.',
      ].join("\n"),
    })
  })

  it("normalizes a missing/unrecognized severity to unknown rather than crashing", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ "left-pad": { severity: "nonsense" as never } })),
    )
    expect(result.outcome).toBe("fail")
    const written = readRegistry().exceptions
    expect(written[0]).toMatchObject({ severity: "unknown" })
  })

  it("fails with the exact rendered error list when the on-disk registry is malformed", async () => {
    mkdirSync(path.dirname(getRegistryPath()), { recursive: true })
    writeFileSync(
      getRegistryPath(),
      JSON.stringify({ exceptions: [{ id: "not-namespaced", version: 1 }] }),
      "utf8",
    )
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(auditResult({})))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        ".repo-contract/exceptions/security-deps.json failed to load and was left unchanged:",
        '- exceptions[0].id must be a non-empty string beginning with "security-deps:" (got "not-namespaced"). Set it to one that does.',
        "- exceptions[0].justification must be a string. Write one.",
      ].join("\n"),
    })
  })

  it("runs the exact npm audit invocation", () => {
    expect(createSecurityDepsCheck().run).toEqual([
      "npm",
      "audit",
      "--omit=dev",
      "--offline=false",
      "--json",
    ])
    expect(createSecurityDepsCheck().output).toEqual({ format: "json" })
  })

  it("fails with the persisted-write rationale when the registry path is a symlink", async () => {
    const target = path.join(cwd, "real-registry.json")
    writeFileSync(target, JSON.stringify({ exceptions: [] }), "utf8")
    mkdirSync(path.dirname(getRegistryPath()), { recursive: true })
    symlinkSync(target, getRegistryPath())
    const check = createSecurityDepsCheck()
    const result = await check.policy(
      makeContext(auditResult({ vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("is a symbolic link")
  })

  it("fails when npm audit's own output.success is true but output.value is a non-object", async () => {
    const check = createSecurityDepsCheck()
    const result = await check.policy(makeContext(makeJsonResult("nope")))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "`npm audit --omit=dev --offline=false --json` printed JSON that is not a version 2 audit report, the form npm 7 and later print. Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again.",
    })
  })
})

describe("deriveSecurityDepsExceptionId()", () => {
  it("joins package/range into the security-deps: id", () => {
    expect(deriveSecurityDepsExceptionId({ package: "vitest", range: "3.0.0 - 3.2.7" })).toBe(
      "security-deps:vitest@3.0.0 - 3.2.7",
    )
  })
})

describe("createSecurityDepsStub()", () => {
  it("returns a fully blank stub with the finding's identity fields mapped in", () => {
    const finding = {
      id: "security-deps:vitest@3.0.0 - 3.2.7",
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate" as const,
    }
    expect(createSecurityDepsStub(finding, finding.id)).toEqual({
      id: "security-deps:vitest@3.0.0 - 3.2.7",
      version: 2,
      justification: "",
      alternatives: "",
      remediation: "",
      method: "",
      exceptionType: "",
      ...BLANK_V2,
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate",
      published: "",
    })
  })
})

describe("normalizeFindings()", () => {
  it("returns an empty array when vulnerabilities is absent", () => {
    expect(normalizeFindings({})).toEqual([])
  })
  it("returns an empty array when vulnerabilities is empty", () => {
    expect(normalizeFindings({ vulnerabilities: {} })).toEqual([])
  })
  it("normalizes a recognized severity value exactly", () => {
    expect(
      normalizeFindings({
        vulnerabilities: { vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } },
      }),
    ).toEqual([
      {
        id: "security-deps:vitest@3.0.0 - 3.2.7",
        package: "vitest",
        range: "3.0.0 - 3.2.7",
        severity: "moderate",
      },
    ])
  })
  it("normalizes a missing severity to unknown", () => {
    const [finding] = normalizeFindings({
      vulnerabilities: { vitest: { severity: undefined as unknown as string, range: "1.0.0" } },
    })
    expect(finding?.severity).toBe("unknown")
  })
  it("normalizes an unrecognized severity string to unknown", () => {
    const [finding] = normalizeFindings({
      vulnerabilities: { vitest: { severity: "extreme", range: "1.0.0" } },
    })
    expect(finding?.severity).toBe("unknown")
  })
  it("normalizes a missing range to the literal string unknown", () => {
    const [finding] = normalizeFindings({
      vulnerabilities: { vitest: { severity: "moderate" } },
    })
    expect(finding?.range).toBe("unknown")
  })
  it("normalizes an empty-string range to the literal string unknown", () => {
    const [finding] = normalizeFindings({
      vulnerabilities: { vitest: { severity: "moderate", range: "" } },
    })
    expect(finding?.range).toBe("unknown")
  })
  it("normalizes a non-string range to the literal string unknown", () => {
    const [finding] = normalizeFindings({
      vulnerabilities: { vitest: { severity: "moderate", range: 42 as unknown as string } },
    })
    expect(finding?.range).toBe("unknown")
  })
  it("produces one finding per vulnerable package, in encounter order", () => {
    const findings = normalizeFindings({
      vulnerabilities: {
        vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" },
        "left-pad": { severity: "low", range: "1.0.0" },
      },
    })
    expect(findings.map((f) => f.package)).toEqual(["vitest", "left-pad"])
  })
})

describe("evaluateFinding()", () => {
  const finding = {
    id: "security-deps:vitest@3.0.0 - 3.2.7",
    package: "vitest",
    range: "3.0.0 - 3.2.7",
    severity: "moderate" as const,
  }
  it("is unmatched when there is no record", () => {
    expect(evaluateFinding(finding, undefined)).toEqual({ verdict: "unmatched", missing: [] })
  })
  it("is insufficient when the record is missing required fields, listing exactly what's missing", () => {
    const record = {
      id: finding.id,
      version: 1 as const,
      justification: "",
      alternatives: "",
      remediation: "",
      method: "" as const,
      exceptionType: "" as const,
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate" as const,
      published: "",
    }
    expect(evaluateFinding(finding, record)).toEqual({
      verdict: "insufficient",
      missing: ["justification", "alternatives", "remediation", "method", "exceptionType"],
    })
  })
  it("is permitted when the record is complete", () => {
    const record = {
      id: finding.id,
      version: 1 as const,
      justification: "j",
      alternatives: "a",
      remediation: "r",
      method: "independent-human-review" as const,
      exceptionType: "accepted-risk" as const,
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate" as const,
      published: "",
    }
    expect(evaluateFinding(finding, record)).toEqual({ verdict: "permitted", missing: [] })
  })
  it("forbids a critical-severity finding outright, whatever its record says", () => {
    const record = {
      id: finding.id,
      version: 1 as const,
      justification: "",
      alternatives: "",
      remediation: "",
      method: "" as const,
      exceptionType: "" as const,
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "critical" as const,
      published: "",
    }
    expect(evaluateFinding({ ...finding, severity: "critical" }, record)).toEqual({
      verdict: "forbidden",
      missing: [],
    })
  })
})

describe("SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord()", () => {
  const core = { id: "security-deps:vitest@3.0.0 - 3.2.7", version: 1 as const, justification: "" }
  function getValidRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      alternatives: "",
      remediation: "",
      method: "",
      exceptionType: "",
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate",
      published: "",
      ...overrides,
    }
  }

  it("builds the full record when every field is valid and the id matches", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(core, getValidRaw(), 0, errors)
    expect(errors).toEqual([])
    expect(record).toEqual({
      id: "security-deps:vitest@3.0.0 - 3.2.7",
      version: 1,
      justification: "",
      alternatives: "",
      remediation: "",
      method: "",
      exceptionType: "",
      package: "vitest",
      range: "3.0.0 - 3.2.7",
      severity: "moderate",
      published: "",
    })
  })
  it("returns undefined when the security fields are invalid", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      core,
      getValidRaw({ method: "not-a-method" }),
      0,
      errors,
    )
    expect(record).toBeUndefined()
    expect(errors.length).toBeGreaterThan(0)
  })
  it("returns undefined when package is missing/empty", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      core,
      getValidRaw({ package: "" }),
      0,
      errors,
    )
    expect(record).toBeUndefined()
    expect(errors).toContain("exceptions[0].package must be a non-empty string. Write one.")
  })
  it("returns undefined when range is missing/empty", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      core,
      getValidRaw({ range: "" }),
      0,
      errors,
    )
    expect(record).toBeUndefined()
    expect(errors).toContain("exceptions[0].range must be a non-empty string. Write one.")
  })
  it("accepts every recognized severity value, including unknown", () => {
    for (const severity of ["info", "low", "moderate", "high", "critical", "unknown"]) {
      const errors: string[] = []
      const idCore = { ...core }
      const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
        idCore,
        getValidRaw({ severity }),
        0,
        errors,
      )
      expect(errors).toEqual([])
      expect(record?.severity).toBe(severity)
    }
  })
  it("returns undefined and pushes the exact message when severity is not a recognized value", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      core,
      getValidRaw({ severity: "extreme" }),
      0,
      errors,
    )
    expect(record).toBeUndefined()
    expect(errors).toContain(
      'exceptions[0].severity must be one of "info", "low", "moderate", "high", "critical", "unknown" (got "extreme"). Set it to one of those.',
    )
  })
  it("returns undefined when severity is not a string at all", () => {
    const errors: string[] = []
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      core,
      getValidRaw({ severity: 42 }),
      0,
      errors,
    )
    expect(record).toBeUndefined()
  })
  it("returns undefined and reports a mismatched id, without ever double-reporting field errors", () => {
    const errors: string[] = []
    const mismatchedCore = { ...core, id: "security-deps:wrong@1.0.0" }
    const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
      mismatchedCore,
      getValidRaw(),
      0,
      errors,
    )
    expect(record).toBeUndefined()
    expect(errors).toEqual([
      'exceptions[0].id "security-deps:wrong@1.0.0" does not match the id derived from its own package/range ("security-deps:vitest@3.0.0 - 3.2.7"). Set the id to the derived one.',
    ])
  })
})

describe("createSecurityDepsCheck(): remediation time frames", () => {
  const getDay = (offset: number): string => {
    const date = new Date(`${TODAY}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + offset)
    return date.toISOString().slice(0, 10)
  }
  const recordFor = (severity: string, published: string) =>
    completeRecord({
      id: deriveId({ package: "vitest", range: "<4" }),
      range: "<4",
      severity,
      published,
    })
  const run = (severity: string, options?: Parameters<typeof createSecurityDepsCheck>[0]) =>
    createSecurityDepsCheck(options).policy(
      makeContext(auditResult({ vitest: { severity, range: "<4" } })),
    )

  it.each([
    ["high", 14],
    ["moderate", 30],
    ["low", 90],
    ["info", 90],
    ["unknown", 14],
  ] as const)(
    "accepts a %s finding until %i days after its advisory, and fails the day after",
    async (severity, days) => {
      writeRegistry([recordFor(severity, getDay(-days))])
      expect((await run(severity)).outcome).toBe("pass")
      writeRegistry([recordFor(severity, getDay(-days - 1))])
      const late = await run(severity)
      expect(late.outcome).toBe("fail")
      expect(late.rationale).toContain(
        `past its remediation time frame: a ${severity} advisory published ${getDay(-days - 1)} was due by ${getDay(-1)}; update, replace or remove vitest`,
      )
    },
  )

  it("refuses a publication day after today, which would stretch the time frame", async () => {
    writeRegistry([recordFor("high", getDay(1))])
    const result = await run("high")
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      `published ${getDay(1)}, which is after today (${TODAY}); write the day the advisory was published, as its GitHub advisory page gives it`,
    )
    writeRegistry([recordFor("high", TODAY)])
    expect((await run("high")).outcome).toBe("pass")
  })

  it("judges a future day as its own verdict, before the frame", () => {
    const finding = { id: "x", package: "vitest", range: "<4", severity: "high" as const }
    const record = recordFor("high", "2099-01-01") as never
    expect(evaluateTimeFrame(finding, record, REMEDIATION_DAYS, "2026-12-22")).toEqual({
      verdict: "future",
    })
  })

  it("needs the advisory's publication day before it accepts a finding", async () => {
    writeRegistry([recordFor("moderate", "")])
    const result = await run("moderate")
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "exception incomplete (missing: published); fill these in its record in .repo-contract/exceptions/security-deps.json, with published as the day the advisory was published (YYYY-MM-DD, from its advisory page)",
    )
  })

  it("refuses a publication day that is not a real YYYY-MM-DD day", () => {
    for (const published of ["2026-02-30", "26-01-01", "2026-1-01", 20260101, null]) {
      const errors: string[] = []
      const record = SECURITY_DEPS_EXCEPTION_SCHEMA.validateRecord(
        { id: deriveId({ package: "vitest", range: "<4" }), version: 1, justification: "" },
        {
          alternatives: "",
          remediation: "",
          method: "",
          exceptionType: "",
          package: "vitest",
          range: "<4",
          severity: "moderate",
          published,
        },
        0,
        errors,
      )
      expect(record, String(published)).toBeUndefined()
      expect(errors.join(" "), String(published)).toContain("exceptions[0].published must be")
    }
  })

  it("takes frames of the repo's own, and refuses unusable ones", async () => {
    writeRegistry([recordFor("high", getDay(-3))])
    expect((await run("high", { remediationDays: { high: 2 } })).outcome).toBe("fail")
    expect((await run("high", { remediationDays: { high: 3 } })).outcome).toBe("pass")
    for (const high of [0, 365]) {
      const result = await run("high", { remediationDays: { high } })
      expect(result.rationale, String(high)).not.toContain(
        "createSecurityDepsCheck({ remediationDays })",
      )
    }
    for (const high of [-1, 1.5, 366, Number.NaN]) {
      const result = await run("high", { remediationDays: { high } })
      expect(result.outcome, String(high)).toBe("fail")
      expect(result.rationale, String(high)).toContain(
        "createSecurityDepsCheck({ remediationDays })",
      )
    }
  })

  it("reads the clock it is given", async () => {
    writeRegistry([recordFor("high", "2026-01-01")])
    expect((await run("high", { getNow: () => new Date("2026-01-15T23:59:59Z") })).outcome).toBe(
      "pass",
    )
    expect((await run("high", { getNow: () => new Date("2026-01-16T00:00:00Z") })).outcome).toBe(
      "fail",
    )
  })

  it("still forbids a critical advisory, whatever its record and frames say", async () => {
    writeRegistry([recordFor("critical", TODAY)])
    const result = await run("critical")
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("a critical advisory, which no record can accept")
  })
})

describe("computeRemediationDue() and evaluateTimeFrame()", () => {
  it("adds the frame in calendar days, across months and leap days", () => {
    expect(computeRemediationDue("2026-12-25", 14)).toBe("2027-01-08")
    expect(computeRemediationDue("2028-02-20", 14)).toBe("2028-03-05")
    expect(computeRemediationDue("2026-03-01", 0)).toBe("2026-03-01")
  })

  it("is permitted through the due day and overdue after it", () => {
    const finding = { id: "x", package: "vitest", range: "<4", severity: "high" as const }
    const record: Parameters<typeof evaluateTimeFrame>[1] = {
      id: "x",
      version: 1,
      justification: "j",
      alternatives: "a",
      remediation: "r",
      method: "independent-human-review",
      exceptionType: "accepted-risk",
      package: "vitest",
      range: "<4",
      severity: "high",
      published: "2026-01-01",
    }
    expect(evaluateTimeFrame(finding, record, REMEDIATION_DAYS, "2026-01-15")).toEqual({
      verdict: "permitted",
      due: "2026-01-15",
    })
    expect(evaluateTimeFrame(finding, record, REMEDIATION_DAYS, "2026-01-16")).toEqual({
      verdict: "overdue",
      due: "2026-01-15",
    })
  })
})
