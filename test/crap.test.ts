import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CRAP_CHECK, CRAP_THRESHOLD, MAX_COMPLEXITY, countSkippedSources } from "../checks/crap.js"
import { makeContext, makeResult } from "./support.js"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-crap-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

/** Matches `checks/crap.ts`'s own private `CRAP_REPORT_PATH`: kept in sync by construction (both build it via `path.join`) rather than by a hardcoded literal, so a test assertion never hardcodes a `/`-only separator that fails on Windows. */
const CRAP_REPORT_PATH = path.join("reports", "crap.json")

/** Writes `reports/crap.json`, matching what `crap4ts --output` writes for real: see coverage.test.ts's identical `writeSummary()` convention. */
function writeCrapReport(value: unknown): void {
  mkdirSync(path.join(process.cwd(), "reports"), { recursive: true })
  writeFileSync(path.join(process.cwd(), CRAP_REPORT_PATH), JSON.stringify(value), "utf8")
}

describe("crap", () => {
  it("scores the package's own source and leaves out the managed copies under src/_ipc", () => {
    expect(CRAP_CHECK.run).toEqual(
      expect.arrayContaining(["crap4ts", "src", "--ignore", "**/_ipc/**"]),
    )
    const args = CRAP_CHECK.run as readonly string[]
    expect(args.indexOf("--ignore")).toBe(args.indexOf("src") + 1)
  })

  it("fails when crap4ts terminated abnormally, naming crap4ts (not a blank tool name) in the rationale", async () => {
    const result = await CRAP_CHECK.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result).toEqual({
      outcome: "fail",
      rationale: "crap4ts did not run to completion (status: timed_out).",
    })
  })

  it("passes when every function is within budget", async () => {
    writeCrapReport({
      functions: [{ file: "a.ts", name: "f", startLine: 1, complexity: 2, crap: 2 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "pass",
      rationale: `CRAP: no function above CRAP ${String(CRAP_THRESHOLD)} or complexity ${String(MAX_COMPLEXITY)} (1 analyzed).`,
    })
  })

  it("fails, listing offenders sorted worst-first, for a CRAP-threshold violation", async () => {
    writeCrapReport({
      functions: [
        { file: "a.ts", name: "low", startLine: 1, complexity: 2, crap: 31 },
        { file: "a.ts", name: "high", startLine: 5, complexity: 2, crap: 99 },
      ],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    const highIdx = result.rationale.indexOf("high")
    const lowIdx = result.rationale.indexOf("low")
    expect(highIdx).toBeGreaterThan(-1)
    expect(highIdx).toBeLessThan(lowIdx)
  })

  it("fails for a raw-complexity ceiling violation even with CRAP within budget, omitting the CRAP section entirely (no CRAP offenders)", async () => {
    writeCrapReport({
      functions: [{ file: "a.ts", name: "f", startLine: 1, complexity: 21, crap: 1 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Complexity ceiling (20) exceeded by 1 function(s):",
        "- a.ts:1 f: complexity 21",
        "Split or add tests for each function listed above.",
      ].join("\n"),
    })
  })

  it("fails when a function's crap/complexity score is unreadable (NaN)", async () => {
    writeCrapReport({
      functions: [{ file: "a.ts", name: "f", startLine: 1, complexity: Number.NaN, crap: 1 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("unreadable CRAP/complexity score")
  })

  it("fails when crap4ts produced invalid JSON report data (no functions array)", async () => {
    writeCrapReport({ notFunctions: [] })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "CRAP: crap4ts wrote a report with no functions list. Delete reports/crap.json and run the check again; if it repeats, the installed crap4ts does not match this standard, so run npm install.",
    })
  })

  it("warns instead of failing when Tests already failed, leaving no coverage to weight against", async () => {
    // No reports/crap.json written: exactly what happens when crap4ts never ran.
    const result = await CRAP_CHECK.policy(
      makeContext(makeResult({ exitCode: 1 }), {
        evidence: {
          version: 1,
          startedAt: "",
          completedAt: "",
          durationMs: 0,
          checks: { Tests: makeResult({ exitCode: 1 }) },
        },
      }),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale:
        "CRAP: not evaluated, because the `Tests` run did not pass, so there is no coverage to weight complexity against (see `Tests`). Fix `Tests` first, then run the check again.",
    })
  })

  it("fails, appending printed output, when no readable report file exists and Tests did not fail", async () => {
    const result = await CRAP_CHECK.policy(
      makeContext(makeResult({ stdout: "raw crap4ts output" })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: `CRAP: crap4ts wrote no readable ${CRAP_REPORT_PATH} (no coverage/coverage-final.json?). Run \`Tests\` with coverage on, then run the check again.\nraw crap4ts output`,
    })
  })

  it("fails (not warn) when no readable report file exists but Tests exited 0, with no trailing output", async () => {
    const result = await CRAP_CHECK.policy(
      makeContext(makeResult(), {
        evidence: {
          version: 1,
          startedAt: "",
          completedAt: "",
          durationMs: 0,
          checks: { Tests: makeResult({ exitCode: 0 }) },
        },
      }),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: `CRAP: crap4ts wrote no readable ${CRAP_REPORT_PATH} (no coverage/coverage-final.json?). Run \`Tests\` with coverage on, then run the check again.`,
    })
  })

  it("fails when the parsed JSON value is null", async () => {
    writeCrapReport(null)
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "CRAP: crap4ts wrote a report with no functions list. Delete reports/crap.json and run the check again; if it repeats, the installed crap4ts does not match this standard, so run npm install.",
    })
  })

  it("fails, listing every unreadable function with file:line name, exactly", async () => {
    writeCrapReport({
      functions: [
        { file: "a.ts", name: "f", startLine: 3, complexity: Number.NaN, crap: 1 },
        {
          file: "b.ts",
          name: "g",
          startLine: 7,
          complexity: 1,
          crap: Number.POSITIVE_INFINITY,
        },
      ],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "CRAP: 2 function(s) with an unreadable CRAP/complexity score. Run `Tests` with coverage on, then run the check again:",
        "- a.ts:3 f",
        "- b.ts:7 g",
      ].join("\n"),
    })
  })

  it("omits the complexity-ceiling section entirely when only CRAP is exceeded", async () => {
    writeCrapReport({
      functions: [{ file: "a.ts", name: "f", startLine: 1, complexity: 1, crap: 40 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "CRAP threshold (30) exceeded by 1 function(s):",
        "- a.ts:1 f: CRAP 40",
        "Split or add tests for each function listed above.",
      ].join("\n"),
    })
  })

  it("does not flag a function at exactly the CRAP threshold or exactly the complexity ceiling (both are > , not >=)", async () => {
    writeCrapReport({
      functions: [
        {
          file: "a.ts",
          name: "f",
          startLine: 1,
          complexity: MAX_COMPLEXITY,
          crap: CRAP_THRESHOLD,
        },
      ],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("pass")
  })

  it("counts only the functions that actually exceed each ceiling, ignoring compliant ones mixed in", async () => {
    writeCrapReport({
      functions: [
        { file: "a.ts", name: "okCrap", startLine: 1, complexity: 1, crap: 1 },
        { file: "a.ts", name: "okComplexity", startLine: 2, complexity: 1, crap: 1 },
        { file: "a.ts", name: "badCrap", startLine: 3, complexity: 1, crap: 40 },
        { file: "a.ts", name: "badComplexity", startLine: 4, complexity: 25, crap: 1 },
      ],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "CRAP threshold (30) exceeded by 1 function(s):",
        "- a.ts:3 badCrap: CRAP 40",
        "Complexity ceiling (20) exceeded by 1 function(s):",
        "- a.ts:4 badComplexity: complexity 25",
        "Split or add tests for each function listed above.",
      ].join("\n"),
    })
  })

  it("sorts multiple complexity offenders worst-first, same as CRAP offenders", async () => {
    writeCrapReport({
      functions: [
        { file: "a.ts", name: "low", startLine: 1, complexity: 21, crap: 1 },
        { file: "a.ts", name: "high", startLine: 5, complexity: 99, crap: 1 },
      ],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
    const highIdx = result.rationale.indexOf("high")
    const lowIdx = result.rationale.indexOf("low")
    expect(highIdx).toBeGreaterThan(-1)
    expect(highIdx).toBeLessThan(lowIdx)
  })
})

describe("crap -- a narrowed run", () => {
  const getNarrowed = (sources: string[], tests = ["test/a.test.ts"]) => ({
    scope: {
      schemaVersion: 1 as const,
      scope: "affected" as const,
      reason: "r",
      changedFiles: [],
      tests,
      sources,
      mutate: [],
    },
  })
  const getFn = (file: string, crap: number, complexity = 2) => ({
    file,
    name: "f",
    startLine: 1,
    complexity,
    crap,
  })

  it("passes without a report when no test is affected", async () => {
    const result = await CRAP_CHECK.policy({ ...makeContext(makeResult()), ...getNarrowed([], []) })
    expect(result).toEqual({
      outcome: "pass",
      rationale: "CRAP: no test file is affected, so no function was measured.",
    })
  })

  it("weighs only the functions of the affected files: the rest read as untested only because their tests did not run", async () => {
    writeCrapReport({ functions: [getFn("src/a.ts", 5), getFn("src/other.ts", 900, 99)] })
    const result = await CRAP_CHECK.policy({
      ...makeContext(makeResult()),
      ...getNarrowed(["src/a.ts"]),
    })
    expect(result).toEqual({
      outcome: "pass",
      rationale: `CRAP: no function above CRAP ${String(CRAP_THRESHOLD)} or complexity ${String(MAX_COMPLEXITY)} (1 analyzed in the affected files).`,
    })
  })

  it("still fails an affected file's function that is too risky or too complex", async () => {
    writeCrapReport({
      functions: [
        getFn("src/a.ts", CRAP_THRESHOLD + 1),
        getFn("src/b.ts", 1, MAX_COMPLEXITY + 1),
        getFn("src/c.ts", 999),
      ],
    })
    const result = await CRAP_CHECK.policy({
      ...makeContext(makeResult()),
      ...getNarrowed(["src/a.ts", "src/b.ts"]),
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("src/a.ts:1")
    expect(result.rationale).toContain("src/b.ts:1")
    expect(result.rationale).not.toContain("src/c.ts")
  })

  it("matches files whether crap4ts reports them relative or absolute", async () => {
    writeCrapReport({
      functions: [
        getFn(path.join(cwd, "src", "a.ts"), CRAP_THRESHOLD + 5),
        getFn("./src/b.ts", CRAP_THRESHOLD + 5),
      ],
    })
    const result = await CRAP_CHECK.policy({
      ...makeContext(makeResult()),
      ...getNarrowed(["src/a.ts", "src/b.ts"]),
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("a.ts:1")
    expect(result.rationale).toContain("b.ts:1")
  })

  it("judges the whole report when the run was not narrowed", async () => {
    writeCrapReport({ functions: [getFn("src/other.ts", 900, 99)] })
    const result = await CRAP_CHECK.policy(makeContext(makeResult()))
    expect(result.outcome).toBe("fail")
  })
})

/** Writes an empty file at `rel` under the test's working directory. */
function touch(rel: string): void {
  mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true })
  writeFileSync(path.join(cwd, rel), "export {}\n", "utf8")
}

describe("countSkippedSources: the source files crap4ts does not read", () => {
  it("counts .mjs, .cjs, .mts and .cts files under the scan paths, and nothing crap4ts does read", () => {
    for (const file of [
      "src/a.mjs",
      "src/b.cjs",
      "src/deep/c.mts",
      "src/d.cts",
      "src/e.ts",
      "src/f.js",
      "src/g.tsx",
    ])
      touch(file)
    expect(countSkippedSources(["src", "--coverage", "x.json"], cwd)).toBe(4)
  })

  it("reads scan paths only up to the first flag, and a scan path may name one file", () => {
    touch("src/a.mjs")
    touch("other/b.mjs")
    touch("one.mjs")
    expect(countSkippedSources(["one.mjs", "--threshold", "other"], cwd)).toBe(1)
  })

  it("leaves out declaration files, node_modules and every --ignore glob", () => {
    for (const file of [
      "src/a.d.mts",
      "src/b.d.cts",
      "src/node_modules/x/c.mjs",
      "src/_ipc/d.mjs",
      "src/run-e.mjs",
      "src/f.mjs",
      "src/g.d.mts.mjs",
    ])
      touch(file)
    expect(
      countSkippedSources(["src", "--ignore", "**/_ipc/**", "--ignore", "src/run-*.mjs"], cwd),
    ).toBe(2)
  })

  it("counts a file once when two scan paths reach it, and 0 for a scan path that is missing", () => {
    touch("src/a.mjs")
    expect(countSkippedSources(["src", "src/a.mjs", "missing"], cwd)).toBe(1)
  })
})

describe("crap: the note on files crap4ts skips", () => {
  const note = (n: number) =>
    `Not scored: ${String(n)} .mjs, .cjs, .mts or .cts file(s) under the scanned paths, because crap4ts reads only .ts, .tsx, .js and .jsx. Coverage and Mutation judge them.`

  it("adds the note to a pass when the scanned paths hold such files", async () => {
    touch("src/a.mjs")
    writeCrapReport({
      functions: [{ file: "src/b.ts", name: "f", startLine: 1, complexity: 2, crap: 2 }],
    })
    const result = await CRAP_CHECK.policy(
      makeContext(makeResult({ args: ["src", "--coverage", "c.json"] })),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: `CRAP: no function above CRAP ${String(CRAP_THRESHOLD)} or complexity ${String(MAX_COMPLEXITY)} (1 analyzed).\n${note(1)}`,
    })
  })

  it("adds the note to a failure, before what to do", async () => {
    touch("src/a.mjs")
    touch("src/b.cjs")
    writeCrapReport({
      functions: [{ file: "src/c.ts", name: "f", startLine: 1, complexity: 2, crap: 40 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult({ args: ["src"] })))
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        `CRAP threshold (${String(CRAP_THRESHOLD)}) exceeded by 1 function(s):`,
        "- src/c.ts:1 f: CRAP 40",
        note(2),
        "Split or add tests for each function listed above.",
      ].join("\n"),
    })
  })

  it("adds no note when every scanned file is one crap4ts reads", async () => {
    touch("src/a.ts")
    writeCrapReport({
      functions: [{ file: "src/a.ts", name: "f", startLine: 1, complexity: 2, crap: 2 }],
    })
    const result = await CRAP_CHECK.policy(makeContext(makeResult({ args: ["src"] })))
    expect((result as { rationale: string }).rationale).not.toContain("Not scored")
  })
})
