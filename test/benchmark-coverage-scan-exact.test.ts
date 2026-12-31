import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  getDeclaredCoverage,
  scanCoverage,
  getUnmeasuredSuites,
} from "../scripts/benchmark/coverage/scan.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-coverage-scan-exact-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), text)
}
const SUITE = "export default { functions: [] }\n"

describe("getUnmeasuredSuites", () => {
  it("lists only suites with a suite.mjs and no results, in name order", () => {
    put("benchmarks/zeta/suite.mjs", SUITE)
    put("benchmarks/alpha/suite.mjs", SUITE)
    put("benchmarks/done/suite.mjs", SUITE)
    put("benchmarks/done/results.json", "{}")
    put("benchmarks/notes/README.md", "")
    expect(getUnmeasuredSuites(dir)).toEqual(["alpha", "zeta"])
  })
})

describe("getDeclaredCoverage", () => {
  const getFailing = (script: string): unknown => {
    put("benchmarks/s/suite.mjs", script)
    return getDeclaredCoverage(dir, "s")
  }

  it("names a suite's error line, else its last line of output, else that it printed nothing", () => {
    expect(
      getFailing('console.error("one\\nRangeError: too big\\nthree"); process.exit(1)\n'),
    ).toEqual({
      error: "RangeError: too big",
    })
    expect(getFailing('console.error("one\\ntwo\\nthree"); process.exit(1)\n')).toEqual({
      error: "three",
    })
    expect(getFailing("process.exit(1)\n")).toEqual({ error: "it exited without output" })
  })
})

describe("getDeclaredCoverage, hostile suites", () => {
  it("reads the declaration when the suite or the package prints to stdout as it loads", () => {
    put(
      "benchmarks/s/suite.mjs",
      'console.log("loading {"); export default { functions: [{ id: "f", covers: { fn: "f" } }], notBenchmarked: {} }\n',
    )
    expect(getDeclaredCoverage(dir, "s")).toEqual({
      coverage: { benchmarks: [{ id: "f", covers: { fn: "f" } }], notBenchmarked: {} },
    })
  })

  it("stops a suite that never finishes loading, and says so", () => {
    put("benchmarks/s/suite.mjs", "setInterval(() => {}, 1000)\nawait new Promise(() => {})\n")
    const started = Date.now()
    expect(getDeclaredCoverage(dir, "s", 500)).toEqual({
      error:
        "it did not finish loading within 0.5 s. A suite's top level only declares its benchmarks: move any work it starts, such as a server or a timer, into a benchmark",
    })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it("keeps every line of an error that lists its problems, to the end of the output", () => {
    put(
      "benchmarks/s/suite.mjs",
      'process.stderr.write("Error: two problems:\\n- one\\n- two\\n"); process.exit(1)\n',
    )
    expect(getDeclaredCoverage(dir, "s")).toEqual({ error: "Error: two problems: - one - two" })
  })

  it("reports a suite that exits cleanly without declaring anything", () => {
    put("benchmarks/s/suite.mjs", "process.exit(0)\n")
    expect(getDeclaredCoverage(dir, "s")).toEqual({
      error:
        "it exited before its declaration was read. A suite.mjs exports its suite as default and never calls process.exit",
    })
  })
})

describe("scanCoverage, suite order", () => {
  it("lists measured and unmeasured suites together in name order", () => {
    put(
      ".repo-contract/api-contract/main/baseline.api.json",
      JSON.stringify({ members: [{ members: [] }] }),
    )
    put("benchmarks/b/results.json", JSON.stringify({ analysis: { coverage: { benchmarks: [] } } }))
    put("benchmarks/a/suite.mjs", SUITE)
    expect(scanCoverage(dir).suites).toEqual(["a", "b"])
  })
})
