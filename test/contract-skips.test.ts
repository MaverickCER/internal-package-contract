import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { REPORT_DIR, runContract } from "../scripts/contract-run.mjs"
import { getOmittedChecks, renderOmitted } from "../scripts/contract-skips.mjs"

const AVAILABLE = ["Lint", "Tests", "Coverage", "SecuritySocket"]

describe("getOmittedChecks()", () => {
  it("lists nothing when every check runs", () => {
    expect(getOmittedChecks({ argv: [], available: AVAILABLE, selected: undefined })).toEqual([])
  })

  it("says a --skip check is named there and how to run it", () => {
    const omitted = getOmittedChecks({
      argv: ["--skip", "Coverage,Tests"],
      available: AVAILABLE,
      selected: ["Lint", "SecuritySocket"],
    })
    expect(omitted).toEqual([
      { id: "Tests", why: "it is named in --skip", enable: "Remove Tests from --skip." },
      { id: "Coverage", why: "it is named in --skip", enable: "Remove Coverage from --skip." },
    ])
  })

  it("says --checks does not name the rest", () => {
    const omitted = getOmittedChecks({
      argv: ["--checks=Lint"],
      available: AVAILABLE,
      selected: ["Lint"],
    })
    expect(omitted.map((item) => item.id)).toEqual(["Tests", "Coverage", "SecuritySocket"])
    expect(omitted[0]).toEqual({
      id: "Tests",
      why: "--checks does not name it",
      enable: "Add Tests to --checks.",
    })
    const only = getOmittedChecks({
      argv: ["--only", "Lint"],
      available: AVAILABLE,
      selected: ["Lint"],
    })
    expect(only).toEqual(omitted)
  })

  it("reads names with spaces around them, in either form of the flag", () => {
    for (const argv of [["--skip", " Tests , Coverage,"], ["--skip= Tests , Coverage,"]])
      expect(
        getOmittedChecks({ argv, available: AVAILABLE, selected: ["Lint"] }).map(({ why }) => why),
      ).toEqual([
        "it is named in --skip",
        "it is named in --skip",
        "--changed: the changed files cannot affect it, so it cannot be affected",
      ])
  })

  it("gives the reason --changed found", () => {
    const [first] = getOmittedChecks({
      argv: ["--changed"],
      available: AVAILABLE,
      selected: ["Lint"],
      changedReason: "only documentation changed",
    })
    expect(first?.why).toBe("--changed: only documentation changed, so it cannot be affected")
    expect(first?.enable).toBe("Run without --changed, or change a file this check reads.")
  })
})

describe("renderOmitted()", () => {
  it("prints one SKIPPED line per check with why and what enables it", () => {
    expect(renderOmitted([])).toBe("")
    expect(
      renderOmitted([
        { id: "Tests", why: "it is named in --skip", enable: "Remove Tests from --skip." },
      ]),
    ).toBe("Not run (1):\n  SKIPPED Tests: it is named in --skip. Remove Tests from --skip.\n")
  })
})

describe("a run that skips checks", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-skips-"))
    process.exitCode = undefined
  })
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    process.exitCode = undefined
  })

  const getFake = (outcome: "pass" | "fail") =>
    vi.fn((_config: unknown, options?: { checks: readonly string[] }) => {
      const ids = options?.checks ?? []
      return Promise.resolve({
        evidence: {
          version: 1,
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: "2026-01-01T00:00:01.000Z",
          durationMs: 1000,
          checks: Object.fromEntries(ids.map((id) => [id, { durationMs: 1 }])),
        },
        verdict: {
          passed: outcome === "pass",
          checks: Object.fromEntries(ids.map((id) => [id, { outcome, rationale: "r" }])),
        },
      })
    })

  it("prints why each --skip check did not run and what runs it, and writes it to the report", async () => {
    let text = ""
    await runContract({
      runRepoContract: getFake("pass") as never,
      config: { checks: { Lint: {}, Tests: {}, Coverage: {} } },
      cwd,
      title: "T",
      argv: ["--skip", "Coverage"],
      env: {},
      out: { write: (chunk: string) => (text += chunk) },
    })
    expect(text).toContain(
      "Not run (1):\n  SKIPPED Coverage: it is named in --skip. Remove Coverage from --skip.",
    )
    const report = JSON.parse(readFileSync(path.join(cwd, REPORT_DIR, "report.json"), "utf8"))
    expect(report.omitted).toEqual([
      { id: "Coverage", why: "it is named in --skip", enable: "Remove Coverage from --skip." },
    ])
    expect(readFileSync(path.join(cwd, REPORT_DIR, "summary.md"), "utf8")).toContain(
      "### Not run\n\n- **Coverage**: it is named in --skip. Remove Coverage from --skip.",
    )
  })

  it("prints the omitted list in the JSON report and no `omitted` key for a full run", async () => {
    let text = ""
    await runContract({
      runRepoContract: getFake("pass") as never,
      config: { checks: { Lint: {}, Tests: {} } },
      cwd,
      title: "T",
      argv: ["--checks", "Lint", "--json"],
      env: {},
      out: { write: (chunk: string) => (text += chunk) },
    })
    expect(JSON.parse(text).omitted[0].id).toBe("Tests")
    let full = ""
    await runContract({
      runRepoContract: getFake("pass") as never,
      config: { checks: { Lint: {} } },
      cwd,
      title: "T",
      argv: ["--json"],
      env: {},
      out: { write: (chunk: string) => (full += chunk) },
    })
    expect(JSON.parse(full)).not.toHaveProperty("omitted")
  })

  it("tells why SecuritySocket did not run and what runs it", async () => {
    let text = ""
    await runContract({
      runRepoContract: getFake("fail") as never,
      config: { checks: { Lint: {}, SecuritySocket: {} } },
      cwd,
      title: "T",
      argv: [],
      env: {},
      out: { write: (chunk: string) => (text += chunk) },
    })
    expect(text).toContain(
      "[SKIPPED] SecuritySocket: Not run: it spends scarce quota, so it runs only after every other check passes. Fix the failing checks, then run the contract again.",
    )
  })
})
