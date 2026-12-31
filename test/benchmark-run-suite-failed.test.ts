// run-suite.mjs, the command every consumer's `npm run benchmark` calls, fails when a benchmark case failed. runSuite
// records a throw inside a case as that tier's `status: "failed"` and carries on, and the results contract accepts the
// status, so without this exit the run passed with cases that measured nothing. Partial results are written only on
// the explicit `--allow-failed`, which the results record as `metadata.allowFailed`.
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const RUN_SUITE = path.join(ROOT, "scripts/benchmark/run-suite.mjs")
const KIT = path.join(ROOT, "scripts/benchmark/kit/index.mjs")

let dir = ""
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-run-suite-"))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Writes a valid one-function suite; `throws` makes the function's run throw a TypeError named "boom". */
function writeSuite(throws: boolean) {
  const long = "A sufficiently long and honest explanation."
  const body = throws
    ? 'throw new TypeError("boom")'
    : "let t = 0; for (let i = 0; i < n; i += 1) t += i; return t"
  writeFileSync(
    path.join(dir, "suite.mjs"),
    [
      `import { defineSuite } from ${JSON.stringify(pathToFileURL(KIT).href)}`,
      `const LONG = ${JSON.stringify(long)}`,
      "export default defineSuite({",
      '  package: { name: "demo", version: "1.2.3" },',
      '  workload: { unit: "item", description: "One item processed per unit of n.", typicalN: 80 },',
      "  tiers: [20, 40, 80, 160],",
      "  endToEnd: {",
      "    purpose: LONG,",
      "    baseline: { description: LONG, setup: (n) => n, run: (n) => n },",
      "    withPackage: { description: LONG, setup: (n) => n, run: (n) => n + 1 },",
      '    variables: [{ name: "items", how: "swept", description: "The tier axis." }],',
      "  },",
      "  functions: [",
      "    {",
      '      id: "sum", name: "sum", why: LONG, poorPerformanceMeans: LONG,',
      '      expectedComplexity: "linear", complexityReason: LONG,',
      '      variables: [{ name: "items", how: "swept", description: "The tier axis." }],',
      '      inEndToEnd: { callsPerOperation: 1, description: "Called once per operation." },',
      `      setup: (n) => n, run: (n) => { ${body} },`,
      "    },",
      "  ],",
      "})",
      "",
    ].join("\n"),
  )
}

function runSuiteCommand(...extra: string[]) {
  return spawnSync(
    process.execPath,
    [
      RUN_SUITE,
      path.join(dir, "suite.mjs"),
      "--quick",
      "--only",
      "sum",
      "--out",
      path.join(dir, "out"),
      ...extra,
    ],
    { cwd: dir, encoding: "utf8", timeout: 120_000 },
  )
}

describe("run-suite.mjs and failed cases", () => {
  it("exits 1, names each failed case on stderr and writes nothing when a case throws", () => {
    writeSuite(true)
    const run = runSuiteCommand()
    expect(run.status).toBe(1)
    expect(run.stderr).toContain("benchmark case(s) failed, so nothing was written")
    expect(run.stderr).toContain("- fn:sum@n20: TypeError: boom")
    expect(run.stderr).toContain("- fn:sum@n320: TypeError: boom")
    expect(existsSync(path.join(dir, "out", "results.json"))).toBe(false)
  }, 150_000)

  it("exits 0 and writes the results when every case completes (control)", () => {
    writeSuite(false)
    const run = runSuiteCommand()
    expect(run.status).toBe(0)
    expect(run.stderr).not.toContain("failed")
    const results = JSON.parse(readFileSync(path.join(dir, "out", "results.json"), "utf8")) as {
      metadata: Record<string, unknown>
    }
    expect(results.metadata["allowFailed"]).toBeUndefined()
  }, 150_000)

  it("writes partial results only with --allow-failed, records it, and still names each failed case", () => {
    writeSuite(true)
    const run = runSuiteCommand("--allow-failed")
    expect(run.status).toBe(0)
    expect(run.stderr).toContain(
      "benchmark case(s) failed; --allow-failed wrote the partial results",
    )
    expect(run.stderr).toContain("- fn:sum@n20: TypeError: boom")
    const results = JSON.parse(readFileSync(path.join(dir, "out", "results.json"), "utf8")) as {
      metadata: Record<string, unknown>
    }
    expect(results.metadata["allowFailed"]).toBe(true)
  }, 150_000)
})
