import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  collectEntries,
  getLatestHistoryEntry,
  getPrimaryMedianMs,
  readJson,
  getResultsToMeasurements,
  tryReadJson,
} from "../scripts/benchmark/lib/results.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-lib-results-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("getPrimaryMedianMs", () => {
  it("prefers totalMs, then a durationMs object, and gives up on anything else", () => {
    expect(getPrimaryMedianMs({ totalMs: { medianMs: 3 }, durationMs: { medianMs: 9 } })).toBe(3)
    expect(getPrimaryMedianMs({ totalMs: { medianMs: 0 } })).toBe(0)
    expect(getPrimaryMedianMs({ durationMs: { medianMs: 9 } })).toBe(9)
    expect(getPrimaryMedianMs({ durationMs: { medianMs: 0 } })).toBe(0)
    expect(getPrimaryMedianMs({ totalMs: {}, durationMs: { medianMs: 9 } })).toBe(9)
    expect(getPrimaryMedianMs({ durationMs: {} })).toBeUndefined()
    expect(getPrimaryMedianMs({ durationMs: 5 })).toBeUndefined()
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(getPrimaryMedianMs({ durationMs: null })).toBeUndefined()
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(getPrimaryMedianMs({ durationMs: "5" })).toBeUndefined()
    expect(getPrimaryMedianMs({})).toBeUndefined()
    expect(getPrimaryMedianMs(undefined)).toBeUndefined()
  })
})

describe("reading json", () => {
  it("tryReadJson returns the parsed file, and null for no path, a missing file or bad json", () => {
    const good = path.join(dir, "good.json")
    writeFileSync(good, '{"a":"é"}', "utf8")
    expect(tryReadJson(good)).toEqual({ a: "é" })
    expect(tryReadJson(undefined)).toBeNull()
    expect(tryReadJson("")).toBeNull()
    expect(tryReadJson(path.join(dir, "missing.json"))).toBeNull()
    const bad = path.join(dir, "bad.json")
    writeFileSync(bad, "{nope", "utf8")
    expect(tryReadJson(bad)).toBeNull()
  })

  it("readJson parses, and throws for a missing file or bad json", () => {
    const good = path.join(dir, "good.json")
    writeFileSync(good, '{"a":"é"}', "utf8")
    expect(readJson(good)).toEqual({ a: "é" })
    expect(() => readJson(path.join(dir, "missing.json"))).toThrow()
    const bad = path.join(dir, "bad.json")
    writeFileSync(bad, "{nope", "utf8")
    expect(() => readJson(bad)).toThrow()
  })
})

describe("collectEntries and getResultsToMeasurements", () => {
  it("flattens every tier of every benchmark, tolerating no results or no tiers", () => {
    expect(collectEntries(undefined)).toEqual([])
    expect(collectEntries({})).toEqual([])
    expect(collectEntries({ results: { a: {} } })).toEqual([])
    expect(
      collectEntries({
        // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
        results: { a: { tiers: { t: { x: 1 } } }, b: { tiers: { u: 2, v: 3 } } },
      }),
    ).toEqual([
      { name: "a", tier: "t", entry: { x: 1 } },
      { name: "b", tier: "u", entry: 2 },
      { name: "b", tier: "v", entry: 3 },
    ])
  })

  it("keeps completed tiers that have a median, carrying object inputs through and nothing else", () => {
    expect(
      getResultsToMeasurements({
        results: {
          g: {
            tiers: {
              ok: { status: "completed", durationMs: { medianMs: 1 }, inputs: { n: 5 } },
              noInputs: { status: "completed", durationMs: { medianMs: 2 } },
              emptyInputs: { status: "completed", durationMs: { medianMs: 3 }, inputs: {} },
              // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
              nullInputs: { status: "completed", durationMs: { medianMs: 4 }, inputs: null },
              // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
              stringInputs: { status: "completed", durationMs: { medianMs: 5 }, inputs: "n" },
              failed: { status: "failed", durationMs: { medianMs: 6 } },
              noMedian: { status: "completed" },
              total: { status: "completed", totalMs: { medianMs: 0 } },
            },
          },
          empty: { tiers: { failed: { status: "failed" } } },
        },
      }),
    ).toEqual({
      g: {
        ok: { medianMs: 1, inputs: { n: 5 } },
        noInputs: { medianMs: 2 },
        emptyInputs: { medianMs: 3, inputs: {} },
        nullInputs: { medianMs: 4 },
        stringInputs: { medianMs: 5 },
        total: { medianMs: 0 },
      },
    })
  })
})

describe("getLatestHistoryEntry", () => {
  it("is the last entry, or undefined when there is none to be had", () => {
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(getLatestHistoryEntry({ entries: [{ a: 1 }, { b: 2 }] })).toEqual({ b: 2 })
    expect(getLatestHistoryEntry({ entries: [] })).toBeUndefined()
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(getLatestHistoryEntry({ entries: "abc" })).toBeUndefined()
    // @ts-expect-error: data read from disk can hold any value, and this is the guard that reports it
    expect(getLatestHistoryEntry({ entries: { 0: 1 } })).toBeUndefined()
    expect(getLatestHistoryEntry({})).toBeUndefined()
    expect(getLatestHistoryEntry(null)).toBeUndefined()
    expect(getLatestHistoryEntry(undefined)).toBeUndefined()
  })
})

describe("getResultsToMeasurements on hostile names", () => {
  it("keeps a benchmark named __proto__ as its own entry and writes nothing onto Object.prototype", () => {
    const results = JSON.parse(
      '{"results":{"__proto__":{"tiers":{"polluted":{"status":"completed","totalMs":{"medianMs":1}}}}}}',
    ) as never
    const measurements = getResultsToMeasurements(results) as Record<string, unknown>
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false)
    expect(Object.keys(measurements)).toEqual(["__proto__"])
    expect(
      Object.keys(Object.getOwnPropertyDescriptor(measurements, "__proto__")?.value as object),
    ).toEqual(["polluted"])
  })
})
