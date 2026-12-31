import { sync as spawnSync } from "cross-spawn"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createArchitectureCheck, ARCHITECTURE_CONFIG_CANDIDATES } from "../checks/architecture.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-architecture-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

describe("architecture", () => {
  it("wires run to depcruise <src> --config <resolved> --output-type json --no-progress, with JSON output declared", () => {
    const check = createArchitectureCheck()
    const run = check.run as string[]
    expect(run).toEqual([
      "depcruise",
      "src",
      "--config",
      run[3],
      "--output-type",
      "json",
      "--no-progress",
    ])
    expect(run[3]).toContain("dependency-cruiser.cjs")
    expect(check.output).toEqual({ format: "json" })
  })

  it("fails, naming dependency-cruiser (not a blank tool name) and the status, when it terminated abnormally", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result).toEqual({
      outcome: "fail",
      rationale: "dependency-cruiser did not run to completion (status: timed_out).",
    })
  })

  it("fails without throwing when result.output is entirely absent (not merely unsuccessful)", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser output could not be parsed as JSON (does `src/` exist?). Create `src/` if it is missing, then run the check again.",
    })
  })

  it("fails, appending the printed output, when output could not be parsed as JSON", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(
        makeResult({
          output: { format: "json", success: false, error: "bad" },
          stdout: "raw depcruise output",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser output could not be parsed as JSON (does `src/` exist?). Create `src/` if it is missing, then run the check again.\nraw depcruise output",
    })
  })

  it("fails when the parsed JSON value is null", async () => {
    const result = await createArchitectureCheck().policy(makeContext(makeJsonResult(null)))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
    })
  })

  it("fails when the parsed JSON value is a non-object primitive", async () => {
    const result = await createArchitectureCheck().policy(makeContext(makeJsonResult(42)))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
    })
  })

  it("fails when the JSON has no summary field at all", async () => {
    const result = await createArchitectureCheck().policy(makeContext(makeJsonResult({})))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
    })
  })

  it("fails when the JSON has no summary.violations array", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(makeContext(makeJsonResult({ summary: {} })))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
    })
  })

  it("passes with 0 violations, noting the bundled config", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(makeJsonResult({ summary: { violations: [], totalCruised: 12 } })),
    )
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toBe(
      "Architecture: 0 violations across 12 module(s) (bundled baseline config).",
    )
  })

  it("recognizes every one of its own documented config-file candidates", async () => {
    expect(ARCHITECTURE_CONFIG_CANDIDATES).toEqual(
      expect.arrayContaining([".dependency-cruiser.cjs", ".dependency-cruiser.json"]),
    )
  })

  it("omits the bundled-baseline note when the consumer has its own config", async () => {
    writeFileSync(
      path.join(cwd, ARCHITECTURE_CONFIG_CANDIDATES[0] ?? ".dependency-cruiser.js"),
      "module.exports = {}",
    )
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(makeJsonResult({ summary: { violations: [], totalCruised: 3 } })),
    )
    expect(result.rationale).toBe("Architecture: 0 violations across 3 module(s).")
  })

  it("warns, listing each finding, on warn/info-only violations", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(
        makeJsonResult({
          summary: {
            totalCruised: 5,
            violations: [
              { from: "a.ts", to: "b.ts", rule: { name: "no-orphans", severity: "warn" } },
            ],
          },
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale: [
        "Architecture: 1 warn/info finding(s), 0 blocking, across 5 module(s) (bundled baseline config). Fix each one you can:",
        "- a.ts -> b.ts [no-orphans]",
      ].join("\n"),
    })
  })

  it("fails, listing only the error(s), with no 'Plus' suffix, when there are no accompanying warn/info findings", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(
        makeJsonResult({
          summary: {
            totalCruised: 5,
            violations: [
              { from: "a.ts", to: "b.ts", rule: { name: "no-circular", severity: "error" } },
            ],
          },
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Architecture: 1 error-severity violation(s) across 5 module(s) (bundled baseline config). Fix each one:",
        "- a.ts -> b.ts [no-circular]",
      ].join("\n"),
    })
  })

  it("fails, listing errors and summarizing extra warn/info, on error-severity violations", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(
        makeJsonResult({
          summary: {
            totalCruised: 5,
            violations: [
              { from: "a.ts", to: "b.ts", rule: { name: "no-circular", severity: "error" } },
              { from: "c.ts", to: "d.ts", rule: { name: "no-orphans", severity: "warn" } },
            ],
          },
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Architecture: 1 error-severity violation(s) across 5 module(s) (bundled baseline config). Fix each one:",
        "- a.ts -> b.ts [no-circular]",
        "Plus 1 warn/info finding(s).",
      ].join("\n"),
    })
  })

  it("renders unknown-rule for a violation with no rule name", async () => {
    const check = createArchitectureCheck()
    const result = await check.policy(
      makeContext(
        makeJsonResult({
          summary: {
            totalCruised: 1,
            violations: [{ from: "a.ts", to: "b.ts" }],
          },
        }),
      ),
    )
    expect(result.rationale).toContain("a.ts -> b.ts [unknown-rule]")
  })
})

describe("the bundled dependency-cruiser rules", () => {
  const config = path.join(
    path.resolve(import.meta.dirname, ".."),
    "config",
    "dependency-cruiser.cjs",
  )
  const depcruise = path.join(
    path.resolve(import.meta.dirname, ".."),
    "node_modules",
    ".bin",
    "depcruise",
  )

  it("refuses source that imports test code or a missing file, and lets test code import test code", () => {
    // On Windows cross-spawn enters `cwd`, then goes back to what process.cwd() says. While that is mocked it stays in
    // the folder, and Windows deletes no folder a process is in.
    vi.restoreAllMocks()
    const put = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
      writeFileSync(path.join(cwd, file), text)
    }
    put("package.json", JSON.stringify({ name: "fixture", type: "module" }))
    put("tsconfig.json", JSON.stringify({ compilerOptions: { allowJs: true, module: "nodenext" } }))
    put(
      "src/a.js",
      'import "../test/support/helper.js"\nimport "./missing.js"\nexport const a = 1\n',
    )
    put("src/b.js", "export const b = 2\n")
    put("test/support/helper.js", 'import "./other.js"\nexport const h = 1\n')
    put("test/support/other.js", "export const o = 1\n")
    put("test/b.test.js", 'import "../src/b.js?second-copy"\nimport "./support/helper.js"\n')
    const result = spawnSync(
      depcruise,
      ["src", "test", "--config", config, "--output-type", "json", "--no-progress"],
      { cwd, encoding: "utf8" },
    )
    const report = JSON.parse(result.stdout) as {
      summary: { violations: { rule: { name: string }; from: string; to: string }[] }
    }
    const found = report.summary.violations
      .filter((violation) => ["not-to-test", "not-to-unresolvable"].includes(violation.rule.name))
      .map((violation) => `${violation.rule.name}: ${violation.from} -> ${violation.to}`)
      .sort()
    expect(found).toEqual([
      "not-to-test: src/a.js -> test/support/helper.js",
      "not-to-unresolvable: src/a.js -> ./missing.js",
    ])
  }, 180_000)
})
