import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest"
import { selectChecks } from "../scripts/contract-args.mjs"
import { NOT_VERIFIED } from "../scripts/contract-report.mjs"
import {
  cleanUp,
  getIsCi,
  getIsStrict,
  getResultText,
  runContract,
} from "../scripts/contract-run.mjs"

const ROOTS: string[] = []
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true })
})
const getRepo = () => {
  const root = mkdtempSync(path.join(tmpdir(), "ipc-contract-run-"))
  ROOTS.push(root)
  return root
}
let exitCode: typeof process.exitCode
beforeEach(() => {
  exitCode = process.exitCode
})
afterEach(() => {
  process.exitCode = exitCode
})

describe("getIsCi()", () => {
  it("is true for a truthy CI value other than false or 0, or under GitHub Actions", () => {
    for (const env of [
      { CI: "true" },
      { CI: "1" },
      { CI: "yes" },
      { GITHUB_ACTIONS: "true" },
      { CI: "false", GITHUB_ACTIONS: "true" },
    ])
      expect(getIsCi(env), JSON.stringify(env)).toBe(true)
    for (const env of [
      {},
      { CI: "" },
      { CI: "false" },
      { CI: "0" },
      { GITHUB_ACTIONS: "false" },
      { GITHUB_ACTIONS: "" },
      { GITHUB_ACTIONS: "1" },
    ])
      expect(getIsCi(env), JSON.stringify(env)).toBe(false)
  })
})

describe("getIsStrict()", () => {
  it("is on for --strict or CI, off for --no-strict, and refuses both together", () => {
    expect(getIsStrict(["--strict"], {})).toBe(true)
    expect(getIsStrict([], { CI: "true" })).toBe(true)
    expect(getIsStrict([], {})).toBe(false)
    expect(getIsStrict(["--no-strict"], { CI: "true" })).toBe(false)
    for (const argv of [
      ["--no-strict", "--strict"],
      ["--strict", "--no-strict"],
    ]) {
      expect(() => getIsStrict(argv, {})).toThrow(
        expect.objectContaining({
          message: "--strict and --no-strict contradict each other. Give one of them.",
          usage: true,
        }),
      )
    }
  })
})

describe("cleanUp()", () => {
  const populate = (root: string) => {
    for (const rel of [
      ".stryker-tmp/x",
      "coverage/lcov.info",
      "reports/vitest/a.json",
      "reports/contract/report.json",
      "reports/other.json",
    ]) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      writeFileSync(path.join(root, rel), "x")
    }
  }
  const getHas = (root: string, rel: string) => existsSync(path.join(root, rel))

  it("always removes the Stryker sandbox, and removes coverage and tool reports only if the run created them", () => {
    const root = getRepo()
    populate(root)
    cleanUp(root, { coverage: true, reports: true })
    expect(getHas(root, ".stryker-tmp")).toBe(false)
    expect(getHas(root, "coverage")).toBe(false)
    expect(getHas(root, "reports/vitest")).toBe(false)
    expect(getHas(root, "reports/other.json")).toBe(false)
    expect(getHas(root, "reports/contract/report.json")).toBe(true)
  })

  it("leaves what was there before the run", () => {
    const root = getRepo()
    populate(root)
    cleanUp(root, { coverage: false, reports: false })
    expect(getHas(root, ".stryker-tmp")).toBe(false)
    expect(getHas(root, "coverage/lcov.info")).toBe(true)
    expect(getHas(root, "reports/vitest/a.json")).toBe(true)
    expect(getHas(root, "reports/other.json")).toBe(true)
  })

  it("treats the two independently, and copes with nothing to remove", () => {
    const root = getRepo()
    populate(root)
    cleanUp(root, { coverage: true, reports: false })
    expect(getHas(root, "coverage")).toBe(false)
    expect(getHas(root, "reports/vitest/a.json")).toBe(true)
    const second = getRepo()
    populate(second)
    cleanUp(second, { coverage: false, reports: true })
    expect(getHas(second, "coverage/lcov.info")).toBe(true)
    expect(getHas(second, "reports/vitest")).toBe(false)
    expect(() => cleanUp(getRepo(), { coverage: true, reports: true })).not.toThrow()
  })
})

describe("runContract()", () => {
  const getEvidence = (checks: Record<string, unknown>) => ({
    version: 1,
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:10.000Z",
    durationMs: 10_000,
    checks,
  })
  type Phase = { passed: boolean; checks: Record<string, { outcome: string; rationale: string }> }
  /** The check ids each phase was asked to run; the progress hooks the runner also passes are not what is under test. */
  const getSelected = (calls: unknown[]) =>
    calls.map((options) => (options as { checks?: string[] } | undefined)?.checks)
  const getFake = (phases: Phase[], calls: unknown[] = []) => {
    let index = 0
    const run = (_config: unknown, options?: { checks: readonly string[] }) => {
      calls.push(options)
      const phase = phases[index++]
      if (!phase) throw new Error("unexpected phase")
      return Promise.resolve({
        evidence: getEvidence(
          Object.fromEntries(
            Object.keys(phase.checks).map((id) => [
              id,
              {
                command: "tool",
                args: [],
                status: "completed",
                exitCode: 0,
                signal: null,
                startedAt: "2026-01-01T00:00:00.000Z",
                completedAt: "2026-01-01T00:00:01.000Z",
                durationMs: 1000,
                stdout: "",
                stderr: "",
              },
            ]),
          ),
        ),
        verdict: phase,
      })
    }
    return run
  }
  const capture = () => {
    const chunks: string[] = []
    return {
      chunks,
      out: { write: (text: string) => chunks.push(text) },
      text: () => chunks.join(""),
    }
  }
  const pass = (rationale = "fine") => ({ outcome: "pass", rationale })
  const getConfig = (...ids: string[]) => ({
    checks: Object.fromEntries(ids.map((id) => [id, {}])),
  })

  it("runs every check in one go when none is deferred, writing the verdict, the report and the exit code", async () => {
    const root = getRepo()
    const calls: unknown[] = []
    const output = capture()
    const result = await runContract({
      runRepoContract: getFake(
        [
          {
            passed: true,
            checks: {
              Lint: pass("lint ok"),
              Docs: { outcome: "warn", rationale: "docs warning\nsecond line" },
            },
          },
        ],
        calls,
      ),
      config: getConfig("Lint", "Docs"),
      cwd: root,
      title: "My contract",
      argv: [],
      env: {},
      out: output.out,
    })
    expect(result).toEqual({ passed: true })
    expect(process.exitCode).toBe(0)
    expect(getSelected(calls)).toEqual([undefined])
    expect(output.text()).toBe(
      [
        "[contract] scope: full (nothing asked for less (--scope affected or auto does))",
        "",
        "My contract",
        "",
        "[PASS] Lint: lint ok",
        "[WARN] Docs: docs warning\nsecond line",
        "",
        "1 pass, 1 warn, 0 not verified, 0 not evaluated (accepted), 0 not evaluated (no exception recorded), 0 fail, 0 skipped.",
        `Report: ${path.join("reports", "contract", "report.json")}`,
        "Logs: reports/contract/logs/<Check>.log (checks that did not pass)",
        "",
        "PASS",
        "",
      ].join("\n"),
    )
    for (const file of ["evidence.json", "report.json", "summary.md"])
      expect(existsSync(path.join(root, "reports/contract", file)), file).toBe(true)
    const report = JSON.parse(
      readFileSync(path.join(root, "reports/contract/report.json"), "utf8"),
    ) as { passed: boolean; exceptions: { total: number }; checks: unknown[] }
    expect(report.passed).toBe(true)
    expect(report.exceptions.total).toBe(0)
    expect(report.checks).toHaveLength(2)
    expect(readFileSync(path.join(root, "reports/contract/summary.md"), "utf8")).toContain(
      "## My contract: passed",
    )
    const written = JSON.parse(
      readFileSync(path.join(root, "reports/contract/evidence.json"), "utf8"),
    ) as Record<string, unknown>
    expect(written).toMatchObject({
      version: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:10.000Z",
      durationMs: 10_000,
    })
    expect(Object.keys(written["checks"] as object).sort()).toEqual(["Docs", "Lint"])
  })

  it("names the selected checks in the heading, and runs only them", async () => {
    const calls: unknown[] = []
    const output = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }], calls),
      config: getConfig("Lint", "Docs", "Tests"),
      cwd: getRepo(),
      title: "T",
      argv: ["--checks", "Lint,Docs"],
      env: {},
      out: output.out,
    })
    expect(getSelected(calls)).toEqual([["Lint", "Docs"]])
    expect(output.text().split("\n")[2]).toBe("T (Lint, Docs)")
    expect(selectChecks(["--checks", "Lint,Docs"], ["Lint", "Docs", "Tests"])).toEqual([
      "Lint",
      "Docs",
    ])
  })

  it("runs the Socket scan second, only when the first phase passed", async () => {
    const calls: unknown[] = []
    const output = capture()
    const result = await runContract({
      runRepoContract: getFake(
        [
          { passed: true, checks: { Lint: pass() } },
          { passed: true, checks: { SecuritySocket: pass("scanned") } },
        ],
        calls,
      ),
      config: getConfig("Lint", "SecuritySocket"),
      cwd: getRepo(),
      title: "T",
      argv: [],
      env: {},
      out: output.out,
    })
    expect(getSelected(calls)).toEqual([["Lint"], ["SecuritySocket"]])
    expect(result.passed).toBe(true)
    expect(output.text()).toContain("[PASS] SecuritySocket: scanned")
    expect(output.text()).toContain("2 pass, 0 warn")
  })

  it("does not run the Socket scan after a failure, and reports it as skipped", async () => {
    const calls: unknown[] = []
    const output = capture()
    const result = await runContract({
      runRepoContract: getFake(
        [{ passed: false, checks: { Lint: { outcome: "fail", rationale: "broken" } } }],
        calls,
      ),
      config: getConfig("Lint", "SecuritySocket"),
      cwd: getRepo(),
      title: "T",
      argv: [],
      env: {},
      out: output.out,
    })
    expect(calls).toHaveLength(1)
    expect(result.passed).toBe(false)
    expect(process.exitCode).toBe(1)
    expect(output.text()).toContain("[FAIL] Lint: broken")
    expect(output.text()).toContain(
      "[SKIPPED] SecuritySocket: Not run: it spends scarce quota, so it runs only after every other check passes. Fix the failing checks, then run the contract again.",
    )
    expect(output.text()).toContain(
      "0 pass, 0 warn, 0 not verified, 0 not evaluated (accepted), 0 not evaluated (no exception recorded), 1 fail, 1 skipped.",
    )
    expect(output.text().endsWith("\nFAIL\n")).toBe(true)
  })

  it("paints each label by its result, and the verdict, when colour is on", async () => {
    const paint = (code: number, text: string) => `\u001B[${String(code)}m${text}\u001B[0m`
    const run = async (phases: Phase[], ...ids: string[]) => {
      const output = capture()
      await runContract({
        runRepoContract: getFake(phases),
        config: getConfig(...ids),
        cwd: getRepo(),
        title: "T",
        argv: [],
        env: { FORCE_COLOR: "1" },
        out: output.out,
      })
      return output.text()
    }
    const unverified = { outcome: "warn", rationale: `${NOT_VERIFIED}no answer): later` }
    const failed = await run(
      [
        {
          passed: false,
          checks: {
            Lint: pass(),
            Pins: unverified,
            Docs: { outcome: "fail", rationale: "broken" },
          },
        },
      ],
      "Lint",
      "Pins",
      "Docs",
      "SecuritySocket",
    )
    expect(failed).toContain(`[${paint(32, "PASS")}] Lint: fine\n`)
    expect(failed).toContain(`[${paint(33, "NOT-VERIFIED")}] Pins: `)
    expect(failed).toContain(`[${paint(31, "FAIL")}] Docs: broken\n`)
    expect(failed).toContain(`[${paint(33, "SKIPPED")}] SecuritySocket: `)
    expect(failed.endsWith(`\n${paint(31, "FAIL")}\n`)).toBe(true)
    const passed = await run([{ passed: true, checks: { Lint: pass() } }], "Lint")
    expect(passed.endsWith(`\n${paint(32, "PASS")}\n`)).toBe(true)
  })

  it("prints a check id once when the rationale already starts with it, and keeps the rationale in the report", async () => {
    const root = getRepo()
    const output = capture()
    await runContract({
      runRepoContract: getFake([
        {
          passed: false,
          checks: {
            Lint: { outcome: "fail", rationale: "Lint: broken\nsecond line" },
            Docs: pass("Docs:no space"),
          },
        },
      ]),
      config: getConfig("Lint", "Docs"),
      cwd: root,
      title: "T",
      argv: [],
      env: {},
      out: output.out,
    })
    expect(output.text()).toContain("[FAIL] Lint: broken\nsecond line\n")
    expect(output.text()).not.toContain("Lint: Lint:")
    expect(output.text()).toContain("[PASS] Docs: Docs:no space\n")
    const report = JSON.parse(
      readFileSync(path.join(root, "reports/contract/report.json"), "utf8"),
    ) as {
      checks: { id: string; rationale: string }[]
    }
    expect(report.checks.find((check) => check.id === "Lint")?.rationale).toBe(
      "Lint: broken\nsecond line",
    )
  })

  it("does not list a skipped Socket scan when it is not part of the run", async () => {
    const output = capture()
    await runContract({
      runRepoContract: getFake([
        { passed: false, checks: { Lint: { outcome: "fail", rationale: "broken" } } },
      ]),
      config: getConfig("Lint", "SecuritySocket"),
      cwd: getRepo(),
      title: "T",
      argv: ["--checks", "Lint"],
      env: {},
      out: output.out,
    })
    // Left out by --checks, it is listed as not run for that reason, not as held back for its quota.
    expect(output.text()).not.toContain("spends scarce quota")
    expect(output.text()).toContain(
      "Not run (1):\n  SKIPPED SecuritySocket: --checks does not name it. Add SecuritySocket to --checks.\n",
    )
  })

  it("tells a non-strict run that an unexcepted result will fail the gate, and a strict one it already did", async () => {
    const unexcepted = {
      outcome: "warn",
      rationale: "Not evaluated (no exception recorded; add x): y",
    }
    const note =
      "Results with no recorded exception fail the CI gate (--strict); record each in .repo-contract/exceptions/environment.json."
    const loose = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Chrome: unexcepted } }]),
      config: getConfig("Chrome"),
      cwd: getRepo(),
      title: "T",
      argv: [],
      env: {},
      out: loose.out,
    })
    expect(loose.text()).toContain(note)
    expect(loose.text()).toContain("[NOT-EVALUATED] Chrome:")
    expect(process.exitCode).toBe(0)
    const strict = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Chrome: unexcepted } }]),
      config: getConfig("Chrome"),
      cwd: getRepo(),
      title: "T",
      argv: ["--strict"],
      env: {},
      out: strict.out,
    })
    expect(strict.text()).not.toContain(note)
    expect(process.exitCode).toBe(1)
    const none = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: getRepo(),
      title: "T",
      argv: [],
      env: {},
      out: none.out,
    })
    expect(none.text()).not.toContain(note)
    const nonStrictNone = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: getRepo(),
      title: "T",
      argv: ["--no-strict"],
      env: { CI: "true" },
      out: nonStrictNone.out,
    })
    expect(nonStrictNone.text()).not.toContain(note)
  })

  it("prints the exceptions in force when there are any", async () => {
    const root = getRepo()
    mkdirSync(path.join(root, ".repo-contract/exceptions"), { recursive: true })
    writeFileSync(
      path.join(root, ".repo-contract/exceptions/socket.json"),
      JSON.stringify({
        exceptions: [{ version: 1, justification: "j", exceptionType: "accepted-risk" }],
      }),
    )
    const output = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: root,
      title: "T",
      argv: [],
      env: {},
      out: output.out,
    })
    expect(output.text()).toContain(
      "\n1 exception(s) across 1 registry (1 legacy version 1, 0 expired, 0 incomplete).\n",
    )
    expect(output.text()).toContain("- socket: 1 (accepted-risk 1); 1 legacy\n")
    const bare = capture()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: getRepo(),
      title: "T",
      argv: [],
      env: {},
      out: bare.out,
    })
    expect(bare.text()).not.toContain("exception(s)")
  })

  it("appends the summary to the GitHub step summary when there is one", async () => {
    const root = getRepo()
    const summary = path.join(root, "step-summary.md")
    writeFileSync(summary, "earlier\n")
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: root,
      title: "Gate",
      argv: [],
      env: { GITHUB_STEP_SUMMARY: summary },
      out: capture().out,
    })
    const written = readFileSync(summary, "utf8")
    expect(written.startsWith("earlier\n## Gate: passed")).toBe(true)
    expect(written.endsWith("\n")).toBe(true)
    const absent = getRepo()
    await runContract({
      runRepoContract: getFake([{ passed: true, checks: { Lint: pass() } }]),
      config: getConfig("Lint"),
      cwd: absent,
      title: "Gate",
      argv: [],
      env: { GITHUB_STEP_SUMMARY: "" },
      out: capture().out,
    })
    expect(existsSync(path.join(absent, "reports/contract/summary.md"))).toBe(true)
  })

  it("cleans up what it created, even when a phase throws, and keeps the contract's own report", async () => {
    const root = getRepo()
    mkdirSync(path.join(root, "coverage"), { recursive: true })
    mkdirSync(path.join(root, ".stryker-tmp"), { recursive: true })
    const getThrowing = () => Promise.reject(new Error("boom"))
    await expect(
      runContract({
        runRepoContract: getThrowing as never,
        config: getConfig("Lint"),
        cwd: root,
        title: "T",
        argv: [],
        env: {},
        out: capture().out,
      }),
    ).rejects.toThrow("boom")
    expect(existsSync(path.join(root, ".stryker-tmp"))).toBe(false)
    expect(existsSync(path.join(root, "coverage"))).toBe(true)

    const fresh = getRepo()
    await runContract({
      runRepoContract: (async () => {
        mkdirSync(path.join(fresh, "coverage"), { recursive: true })
        mkdirSync(path.join(fresh, "reports/vitest"), { recursive: true })
        return { evidence: getEvidence({}), verdict: { passed: true, checks: {} } }
      }) as never,
      config: getConfig("Lint"),
      cwd: fresh,
      title: "T",
      argv: [],
      env: {},
      out: capture().out,
    })
    expect(existsSync(path.join(fresh, "coverage"))).toBe(false)
    expect(existsSync(path.join(fresh, "reports/vitest"))).toBe(false)
    expect(existsSync(path.join(fresh, "reports/contract/report.json"))).toBe(true)
  })
})

describe("runContract() beside a mutation run", () => {
  const run = (root: string, during: () => void) =>
    runContract({
      runRepoContract: (async () => {
        during()
        return { evidence: { schemaVersion: 1, checks: {} }, verdict: { passed: true, checks: {} } }
      }) as never,
      config: { checks: { Lint: { definition: {}, command: { type: "command", run: "true" } } } },
      cwd: root,
      title: "T",
      argv: [],
      env: {},
      out: { write: () => true },
    })
  const addSandbox = (root: string) => {
    mkdirSync(path.join(root, ".stryker-tmp/sandbox-a"), { recursive: true })
    writeFileSync(path.join(root, ".stryker-tmp/sandbox-a/x.ts"), "x")
  }

  it("leaves a sandbox that was in use before the run", async () => {
    const root = getRepo()
    addSandbox(root)
    await run(root, () => undefined)
    expect(existsSync(path.join(root, ".stryker-tmp/sandbox-a/x.ts"))).toBe(true)
  })

  it("removes an empty sandbox, and leaves one it cannot read", async () => {
    const empty = getRepo()
    mkdirSync(path.join(empty, ".stryker-tmp"))
    await run(empty, () => undefined)
    expect(existsSync(path.join(empty, ".stryker-tmp"))).toBe(false)
    const unreadable = getRepo()
    writeFileSync(path.join(unreadable, ".stryker-tmp"), "not a folder")
    await run(unreadable, () => undefined)
    expect(existsSync(path.join(unreadable, ".stryker-tmp"))).toBe(true)
  })

  it("removes a sandbox the run made", async () => {
    const root = getRepo()
    await run(root, () => {
      addSandbox(root)
    })
    expect(existsSync(path.join(root, ".stryker-tmp"))).toBe(false)
  })
})

describe("selectChecks() unknown ids", () => {
  it("names the unknown check and every declared one", () => {
    expect(() => selectChecks(["--checks", "Nope"], ["A", "B"])).toThrow(
      'Unknown check "Nope". Declared checks: A, B. Name one of them.',
    )
    expect(() => selectChecks(["--skip", "Nope"], ["A", "B"])).toThrow(
      'Unknown check "Nope". Declared checks: A, B. Name one of them.',
    )
  })
})

describe("getResultText()", () => {
  it("prefixes the id unless the rationale already starts with exactly `<id>: `", () => {
    expect(getResultText("Lint", "Lint: broken")).toBe("Lint: broken")
    expect(getResultText("Lint", "broken")).toBe("Lint: broken")
    expect(getResultText("Lint", "Lint:broken")).toBe("Lint: Lint:broken")
    expect(getResultText("Lint", "LintX: broken")).toBe("Lint: LintX: broken")
    expect(getResultText("Lint", " Lint: broken")).toBe("Lint:  Lint: broken")
    expect(getResultText("Lint", "")).toBe("Lint: ")
  })
})

describe("runContract and secret values", () => {
  it("writes no secret value from the environment to a log, a report, the step summary or the console", async () => {
    const root = getRepo()
    const secret = "ghs_0123456789abcdefSECRET"
    const summary = path.join(root, "step-summary.md")
    const chunks: string[] = []
    const evidence = {
      command: "tool",
      args: ["--token", secret],
      status: "completed",
      exitCode: 1,
      signal: null,
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:01.000Z",
      durationMs: 1000,
      stdout: `pushing to https://x:${secret}@github.com`,
      stderr: `error: ${secret} refused`,
    }
    const verdict = { outcome: "fail", rationale: `tool failed: ${secret} refused` }
    await runContract({
      runRepoContract: (
        _config: unknown,
        options?: {
          checks?: readonly string[]
          onEvidence?: (id: string, value: unknown) => void
          onVerdict?: (id: string, value: unknown) => void
        },
      ) => {
        options?.onEvidence?.("Lint", evidence)
        options?.onVerdict?.("Lint", verdict)
        return Promise.resolve({
          evidence: {
            version: 1,
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: "2026-01-01T00:00:10.000Z",
            durationMs: 10_000,
            checks: { Lint: evidence },
          },
          verdict: { passed: false, checks: { Lint: verdict } },
        })
      },
      config: { checks: { Lint: {} } },
      cwd: root,
      title: "My contract",
      argv: ["--logs", "all"],
      env: { GITHUB_TOKEN: secret, GITHUB_STEP_SUMMARY: summary },
      out: { write: (text: string) => chunks.push(text) },
      err: { write: (text: string) => chunks.push(text) },
    })
    const written: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, name.name)
        if (name.isDirectory()) walk(file)
        else written.push(readFileSync(file, "utf8"))
      }
    }
    walk(path.join(root, "reports"))
    expect(written.length).toBeGreaterThan(2)
    for (const text of [...written, readFileSync(summary, "utf8"), chunks.join("")]) {
      expect(text).not.toContain(secret)
    }
    expect(written.join("\n")).toContain("[redacted GITHUB_TOKEN]")
    expect(chunks.join("")).toContain("tool failed: [redacted GITHUB_TOKEN] refused")
  })
})
