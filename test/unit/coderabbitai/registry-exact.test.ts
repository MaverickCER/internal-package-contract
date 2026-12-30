import { describe, expect, it } from "vitest"
import {
  getIsLegacyIdOf,
  LEGACY_HASH_LENGTH,
  validateExceptionRegistry,
} from "../../../checks/exception-record.js"
import {
  CODERABBIT_EXCEPTION_SCHEMA,
  deriveCoderabbitExceptionId,
} from "../../../scripts/coderabbitai/registry.js"

const IDENTITY = { file: "src/a.ts", severity: "major", summary: "Do it." }
const getValid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: deriveCoderabbitExceptionId(IDENTITY),
  version: 1,
  ...IDENTITY,
  justification: "Because.",
  alternatives: "",
  remediation: "Tracked.",
  method: "independent-human-review",
  exceptionType: "accepted-risk",
  ...overrides,
})
const validate = (record: Record<string, unknown>) =>
  validateExceptionRegistry([record], CODERABBIT_EXCEPTION_SCHEMA)
const getErrorsOf = (record: Record<string, unknown>) => {
  const result = validate(record)
  if (result.ok) throw new Error("expected invalid")
  return result.errors
}

describe("CODERABBIT_EXCEPTION_SCHEMA", () => {
  it("accepts a complete record", () => {
    const result = validate(getValid())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error("invalid")
    expect(result.records).toHaveLength(1)
    expect(result.records[0]).toMatchObject({
      ...IDENTITY,
      version: 1,
      method: "independent-human-review",
    })
  })

  it("names the field that is missing or empty, and nothing else", () => {
    expect(getErrorsOf(getValid({ file: "" }))).toEqual([
      expect.stringContaining("exceptions[0].file"),
    ])
    expect(getErrorsOf(getValid({ summary: "" }))).toEqual([
      expect.stringContaining("exceptions[0].summary"),
    ])
    expect(getErrorsOf(getValid({ file: undefined }))).toEqual([
      expect.stringContaining("exceptions[0].file"),
    ])
    expect(getErrorsOf(getValid({ summary: 7 }))).toEqual([
      expect.stringContaining("exceptions[0].summary"),
    ])
  })

  it("lists the severities it accepts when given another, whatever its type", () => {
    const expected =
      'exceptions[0].severity must be one of "critical", "major", "minor", "unknown" (got '
    expect(getErrorsOf(getValid({ severity: "blocker" }))).toEqual([
      `${expected}"blocker"). Set it to one of those.`,
    ])
    expect(getErrorsOf(getValid({ severity: 7 }))).toEqual([
      `${expected}7). Set it to one of those.`,
    ])
    expect(getErrorsOf(getValid({ severity: undefined }))).toEqual([
      `${expected}undefined). Set it to one of those.`,
    ])
    for (const severity of ["critical", "major", "minor", "unknown"]) {
      const id = deriveCoderabbitExceptionId({ ...IDENTITY, severity })
      expect(validate(getValid({ severity, id })).ok, severity).toBe(true)
    }
  })

  it("rejects a mechanical re-verification waiver, saying why", () => {
    expect(
      getErrorsOf(
        getValid({ method: "mechanical-reverification", exceptionType: "accepted-risk" }),
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'exceptions[0].method must be "independent-human-review" for a CodeRabbit waiver',
        ),
      ]),
    )
  })

  it("rejects a record whose security fields are invalid even when its own are fine", () => {
    const errors = getErrorsOf(getValid({ exceptionType: "validated-false-positive" }))
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.join("\n")).not.toContain("exceptions[0].file")
    expect(errors.join("\n")).not.toContain("exceptions[0].severity")
    expect(errors.join("\n")).not.toContain("exceptions[0].summary")
  })

  it("rejects an id that does not match the finding it names", () => {
    expect(getErrorsOf(getValid({ id: "coderabbit:src/a.ts:major:000000000000" }))).toEqual([
      expect.stringContaining("does not match the id derived from its own file/severity/summary"),
    ])
  })
})

describe("CodeRabbit record ids, full and legacy", () => {
  const full = deriveCoderabbitExceptionId(IDENTITY)
  const short = full.slice(0, full.lastIndexOf(":") + 1 + LEGACY_HASH_LENGTH)

  it("ends in the full 64-hex SHA-256 of the trimmed summary", () => {
    expect(full).toMatch(/^coderabbit:src\/a\.ts:major:[0-9a-f]{64}$/u)
    expect(deriveCoderabbitExceptionId({ ...IDENTITY, summary: "  Do it.\n" })).toBe(full)
  })

  it("accepts a record with the legacy 12-hex id of the same finding and carries it forward as the full id", () => {
    const result = validate(getValid({ id: short }))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error("invalid")
    expect(result.records[0]?.id).toBe(full)
  })

  it("rejects a 12-hex id that is not the start of the full digest", () => {
    const first = short.charAt(short.length - LEGACY_HASH_LENGTH)
    const wrong = `${short.slice(0, short.length - LEGACY_HASH_LENGTH)}${first === "0" ? "1" : "0"}${short.slice(1 - LEGACY_HASH_LENGTH)}`
    expect(wrong).toHaveLength(short.length)
    expect(getErrorsOf(getValid({ id: wrong }))).toEqual([
      expect.stringContaining("does not match the id derived from its own file/severity/summary"),
    ])
  })
})

describe("getIsLegacyIdOf()", () => {
  const derived = `suppression:eslint:r:src/a:b.ts:${"ab".repeat(32)}`
  it("is true only for the same id with its digest cut to 12 hex characters", () => {
    expect(getIsLegacyIdOf(`suppression:eslint:r:src/a:b.ts:${"ab".repeat(6)}`, derived)).toBe(true)
    for (const id of [
      derived,
      `suppression:eslint:r:src/a:b.ts:${"ab".repeat(5)}a`,
      `suppression:eslint:r:src/a:b.ts:${"ab".repeat(5)}`,
      `suppression:eslint:r:src/a:b.ts:${"AB".repeat(6)}`,
      `suppression:eslint:x:src/a:b.ts:${"ab".repeat(6)}`,
      `suppression:eslint:r:src/a:b.tsx${"ab".repeat(6)}`,
    ])
      expect(getIsLegacyIdOf(id, derived), id).toBe(false)
  })

  it("is false when the cut digest is not all hex, even if the derived id carries the same text", () => {
    for (const digest of ["g1", "1g"]) {
      const odd = `suppression:eslint:r:src/a:b.ts:${digest.repeat(32)}`
      expect(
        getIsLegacyIdOf(`suppression:eslint:r:src/a:b.ts:${digest.repeat(6)}`, odd),
        digest,
      ).toBe(false)
    }
  })
})
