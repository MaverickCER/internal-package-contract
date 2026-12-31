import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCodeRabbitCheck } from "../../../checks/coderabbitai.js"
import { makeContext, makeJsonParseFailure, makeJsonResult, makeResult } from "../../support.js"

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-coderabbit-policy-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

const REGISTRY = ".repo-contract/exceptions/coderabbit.json"
const run = (evidence: unknown) =>
  createCodeRabbitCheck().policy(makeContext(makeJsonResult(evidence)))

describe("createCodeRabbitCheck().policy", () => {
  it("records a CI run as a degradation naming the environment record that would accept it", async () => {
    const result = await run({
      status: "not-applicable",
      reason: "ci",
      expectedProvider: "coderabbit-github-app",
      registryPath: REGISTRY,
      existingRecordCount: 0,
    })
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain("environment:CodeRabbit:not-applicable")
    expect(result.rationale).toContain("CodeRabbit did not run (ci)")
  })

  it("records an unavailable CLI the same way", async () => {
    const result = await run({
      status: "unavailable",
      reason: "cli-not-installed",
      registryPath: REGISTRY,
      existingRecordCount: 0,
    })
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain("environment:CodeRabbit:unavailable")
  })

  it("warns on a review error, since CodeRabbit is advisory, and passes a clean review, neither as a degradation", async () => {
    const failed = await run({
      status: "error",
      message: "boom",
      registryPath: REGISTRY,
      existingRecordCount: 0,
    })
    expect(failed).toEqual({
      outcome: "warn",
      rationale:
        "CodeRabbit review failed: boom Run the CodeRabbit CLI by hand to see the same error.",
    })
    const clean = await run({
      status: "reviewed",
      registryPath: REGISTRY,
      findings: [],
      activeExceptions: {},
      staleExceptions: [],
      scaffoldedIds: [],
    })
    expect(clean).toEqual({
      outcome: "pass",
      rationale: "0 CodeRabbit finding(s) evaluated: all permitted by a complete exception record.",
    })
  })

  it("fails when the script never ran or its output was not JSON", async () => {
    const spawnFailed = await createCodeRabbitCheck().policy(
      makeContext(
        makeResult({ status: "spawn_error", spawnError: "not found", spawnErrorCode: "ENOENT" }),
      ),
    )
    expect(spawnFailed.outcome).toBe("fail")
    expect(spawnFailed.rationale).toContain("tsx could not be spawned (ENOENT): not found")
    const unparsed = await createCodeRabbitCheck().policy(
      makeContext(makeJsonParseFailure("bad", { stdout: "text" })),
    )
    expect(unparsed).toEqual({
      outcome: "fail",
      rationale:
        "CodeRabbit: scripts/coderabbitai/review.ts output could not be parsed as JSON. bad Run `npx tsx scripts/coderabbitai/review.ts` by hand to see its output. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\ntext",
    })
  })
})
