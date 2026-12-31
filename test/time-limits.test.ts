// ASVS 5.0 15.2.2: every check that waits on another service has a time limit, and one stopped at it is "could not run
// here": a warning locally, a failure under --strict until a record accepts it.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"
import { createUpdateFramesCheck } from "../checks/update-frames.js"
import { createStandardChecks } from "../checks/standard.js"
import { buildReport, classifyResult } from "../scripts/contract-report.mjs"
import { makeContext, makeResult } from "./support.js"

const EMPTY = mkdtempSync(path.join(tmpdir(), "ipc-time-limits-"))
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }))

const MINUTE = 60_000

describe("time limits on the checks that call another service", () => {
  it("gives each one a limit, and no other check one", () => {
    const limits = Object.fromEntries(
      Object.entries(createStandardChecks({}))
        .filter(([, check]) => check.timeoutMs !== undefined)
        .map(([id, check]) => [id, check.timeoutMs]),
    )
    expect(limits).toEqual({
      GithubActions: 10 * MINUTE,
      BranchProtection: 5 * MINUTE,
      PackedConsumer: 15 * MINUTE,
      SiblingRanges: 5 * MINUTE,
      DocsLinks: 30 * MINUTE,
      SecurityDeps: 10 * MINUTE,
      SecurityDevDeps: 10 * MINUTE,
      SecuritySocket: 30 * MINUTE,
      CodeScanning: 15 * MINUTE,
    })
  })

  it("turns a run stopped at its limit into a degradation that fails a strict run and names what to do", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(EMPTY)
    try {
      for (const [id, check] of Object.entries(createStandardChecks({}))) {
        if (check.timeoutMs === undefined) continue
        const result = makeResult({
          command: "tool",
          status: "timed_out",
          exitCode: null,
          signal: "SIGTERM",
          completedAt: "2026-01-01T00:10:00.000Z",
          durationMs: check.timeoutMs,
        })
        const verdict = await check.policy(makeContext(result))
        expect(classifyResult(verdict), id).toBe("unexcepted")
        expect(verdict.rationale, id).toContain(`environment:${id}:timeout (no record)`)
        expect(verdict.rationale, id).toContain(
          `${id} ran for its limit of ${String(check.timeoutMs / MINUTE)} minutes and was stopped. Check that this machine can reach the service it calls (SECURITY.md, "Outbound connections"), then run it again. A repository that needs longer sets a larger timeoutMs with createCheckWithEvidence (docs/customizing.md, "Customizing a check").`,
        )
        const report = buildReport({
          results: { [id]: verdict },
          evidenceChecks: {},
          skipped: [],
          strict: true,
          generatedAt: "2026-01-01T00:00:00.000Z",
        })
        expect(report.passed, id).toBe(false)
      }
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe("the time limits in EXCEPTIONS.md", () => {
  it("names every check that has one, as the checks set them", async () => {
    const { readFileSync } = await import("node:fs")
    const text = readFileSync(path.join(import.meta.dirname, "..", "EXCEPTIONS.md"), "utf8")
    const line = /- `<Check>:timeout`[^\n]*(?:\n {2}[^\n]*)*/u.exec(text)?.[0] ?? ""
    const named = [...line.matchAll(/`([A-Z][A-Za-z]+)`/gu)].map((match) => match[1])
    const limited = Object.entries({
      ...createStandardChecks({}),
      // QuickStart keeps the limits of repo-contract's preset, which fail rather than degrade.
      UpdateFrames: createUpdateFramesCheck(),
    })
      .filter(([, check]) => check.timeoutMs !== undefined)
      .map(([id]) => id)
    expect(named.map(String).sort()).toEqual(limited.sort())
  })
})
