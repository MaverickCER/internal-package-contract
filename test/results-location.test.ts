import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { scanComplexity } from "../scripts/benchmark/complexity-scan.mjs"
import {
  getCurrentResults,
  getDefaultOutput,
  getIsCi,
  getSuiteFile,
  LOCAL_DIRECTORY,
  ROOT_SUITE,
  getSuiteDirectories,
} from "../scripts/benchmark/results-location.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-results-location-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (file: string, value: unknown) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), JSON.stringify(value))
}

describe("getIsCi", () => {
  it("is true for the values CI services set, and nothing else", () => {
    expect(getIsCi({ CI: "true" })).toBe(true)
    expect(getIsCi({ CI: "1" })).toBe(true)
    expect(getIsCi({ CI: "false" })).toBe(false)
    expect(getIsCi({ CI: "" })).toBe(false)
    expect(getIsCi({})).toBe(false)
  })
})

describe("getDefaultOutput", () => {
  const suite = path.join("repo", "benchmarks", "performance-runtime")
  it("writes into the suite's own folder in CI, whose figures are the committed ones", () => {
    expect(getDefaultOutput(suite, { CI: "true" })).toBe(suite)
  })
  it("writes under the never-committed local folder anywhere else, one folder per suite", () => {
    expect(path.normalize(getDefaultOutput(suite, {}))).toBe(
      path.join("repo", LOCAL_DIRECTORY, "performance-runtime"),
    )
  })
  it("writes the root suite, benchmarks/suite.mjs, under the local folder at the repository root, never above it", () => {
    const root = path.join("repo", "benchmarks")
    expect(getDefaultOutput(root, { CI: "true" })).toBe(root)
    expect(path.normalize(getDefaultOutput(root, {}))).toBe(path.join("repo", LOCAL_DIRECTORY))
    expect(path.normalize(getDefaultOutput(path.join(root, "benchmarks"), {}))).toBe(
      path.join("repo", LOCAL_DIRECTORY, "benchmarks"),
    )
  })
})

describe("a folder that is not a benchmarks folder", () => {
  it("still gets its own local folder beside its parent, as a suite does", () => {
    expect(path.normalize(getDefaultOutput(path.join("repo", "perf", "suite"), {}))).toBe(
      path.join("repo", LOCAL_DIRECTORY, "suite"),
    )
  })
  it("has no suites when there is no benchmarks folder", () => {
    expect(getSuiteDirectories(dir)).toEqual([])
  })
})

describe("getSuiteFile", () => {
  it("names a file of a suite from the repository root, the root suite's in benchmarks/ itself", () => {
    expect(getSuiteFile("a", "results.json")).toBe("benchmarks/a/results.json")
    expect(getSuiteFile(ROOT_SUITE, "results.json")).toBe("benchmarks/results.json")
    expect(getSuiteFile(ROOT_SUITE, "suite.mjs")).toBe("benchmarks/suite.mjs")
  })
})

describe("getCurrentResults", () => {
  it("is nothing without results, the committed ones alone, and this machine's run in preference", () => {
    expect(getCurrentResults(dir, "a")).toBeUndefined()
    put("benchmarks/a/results.json", {})
    expect(getCurrentResults(dir, "a")).toBe(path.join(dir, "benchmarks", "a", "results.json"))
    put(`${LOCAL_DIRECTORY}/a/results.json`, {})
    expect(getCurrentResults(dir, "a")).toBe(path.join(dir, LOCAL_DIRECTORY, "a", "results.json"))
  })
})

describe("getSuiteDirectories", () => {
  it("lists suites that have results, local or committed, sorted, and nothing else", () => {
    expect(getSuiteDirectories(dir)).toEqual([])
    put("benchmarks/b/results.json", {})
    put("benchmarks/a/results.json", {})
    put("benchmarks/empty/other.json", {})
    put(`${LOCAL_DIRECTORY}/c/results.json`, {})
    writeFileSync(path.join(dir, "benchmarks", "README.md"), "x")
    expect(getSuiteDirectories(dir)).toEqual(["a", "b"])
    put("benchmarks/c/BENCHMARKS.md", "x")
    expect(getSuiteDirectories(dir)).toEqual(["a", "b", "c"])
  })
  it("lists the root suite first when benchmarks/suite.mjs has results, local or committed", () => {
    put("benchmarks/a/results.json", {})
    put(`${LOCAL_DIRECTORY}/results.json`, {})
    expect(getSuiteDirectories(dir)).toEqual(["a"])
    put("benchmarks/suite.mjs", "x")
    expect(getSuiteDirectories(dir)).toEqual([ROOT_SUITE, "a"])
    rmSync(path.join(dir, LOCAL_DIRECTORY), { recursive: true })
    expect(getSuiteDirectories(dir)).toEqual(["a"])
    put("benchmarks/results.json", {})
    expect(getSuiteDirectories(dir)).toEqual([ROOT_SUITE, "a"])
    expect(getCurrentResults(dir, ROOT_SUITE)).toBe(path.join(dir, "benchmarks", "results.json"))
  })
})

describe("the checks read this machine's run", () => {
  const wrapWithGroup = (cls: string | null) => ({
    analysis: {
      complexity: { "fn:x": { class: cls, reason: "insufficient-data", notation: null } },
    },
  })
  it("reports what a local run could not determine, not what the committed results say", () => {
    put("benchmarks/s/results.json", wrapWithGroup("linear"))
    expect(scanComplexity(dir).suites).toEqual(["s"])
    put(`${LOCAL_DIRECTORY}/s/results.json`, wrapWithGroup(null))
    expect(scanComplexity(dir).undetermined.map((u) => u.group)).toEqual(["fn:x"])
  })
  it("reads the root suite's results", () => {
    put("benchmarks/results.json", wrapWithGroup(null))
    expect(scanComplexity(dir).suites).toEqual([ROOT_SUITE])
    expect(scanComplexity(dir).undetermined.map((u) => u.suite)).toEqual([ROOT_SUITE])
  })
})
