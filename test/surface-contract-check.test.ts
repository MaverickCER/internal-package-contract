import { describe, expect, it } from "vitest"
import { evaluateSurfacePolicy, createSurfaceContractCheck } from "../checks/surface-contract.js"
import type { SurfaceEvidence } from "../scripts/surface-contract/run.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const getEvidence = (over: Partial<SurfaceEvidence> = {}): SurfaceEvidence => ({
  currentVersion: "0.3.0",
  status: "compared",
  changes: [],
  requiredLevel: "none",
  minimumRequiredVersion: "0.3.0",
  baselineVersion: "0.3.0",
  baselineStale: false,
  baselineEdited: false,
  changesets: { changesetCount: 0, declaredLevel: "none", satisfied: true },
  ...over,
})
const BREAKING = {
  id: "cli:x:--a",
  kind: "cli-flag-removed",
  impact: "breaking" as const,
  widens: false,
  explanation: "`x` no longer documents --a.",
}

describe("evaluateSurfacePolicy", () => {
  it("fails when the branch rewrote the baseline without a release", () => {
    expect(
      evaluateSurfacePolicy(getEvidence({ baselineEdited: true, baselineStale: true })),
    ).toEqual({
      outcome: "fail",
      rationale:
        "SurfaceContract: this branch changed .repo-contract/surface-contract/baseline.json while package.json stays at 0.3.0, the base branch's version. A baseline moves only with a release, so editing it here would hide this branch's own surface change. Restore it from the base branch and declare the change with `npx changeset add`.",
    })
  })
  it("fails on a baseline the last release did not refresh, before judging any change", () => {
    expect(
      evaluateSurfacePolicy(
        getEvidence({ currentVersion: "0.7.5", baselineVersion: "0.6.0", baselineStale: true }),
      ),
    ).toEqual({
      outcome: "fail",
      rationale:
        "SurfaceContract: .repo-contract/surface-contract/baseline.json records version 0.6.0 but package.json is 0.7.5, so the release that set this version did not refresh it. Run `npx internal-package-contract update-baseline` and commit the result, and add `internal-package-contract update-baseline` to the `version` script after the build so every release pull request refreshes it.",
    })
  })
  it("passes, saying there is nothing to guard, for a package with no CLI, schema or action", () => {
    expect(evaluateSurfacePolicy(getEvidence({ status: "no-surface" }))).toEqual({
      outcome: "pass",
      rationale: "SurfaceContract: no CLI, exported JSON Schema or GitHub Action to guard.",
    })
  })
  it("passes and asks for the new baseline to be committed after creating it", () => {
    const r = evaluateSurfacePolicy(getEvidence({ status: "initial-baseline" }))
    expect(r.outcome).toBe("pass")
    expect(r.rationale).toContain(".repo-contract/surface-contract/baseline.json")
    expect(r.rationale).toContain("commit")
  })
  it("fails in CI when there is a surface and no committed baseline", () => {
    const r = evaluateSurfacePolicy(
      getEvidence({
        status: "missing-baseline",
        changesets: { changesetCount: 0, declaredLevel: "none", satisfied: false },
      }),
    )
    expect(r.outcome).toBe("fail")
    expect(r.rationale).toContain("npx internal-package-contract update-baseline")
  })
  it("passes with no changes and says so", () => {
    expect(evaluateSurfacePolicy(getEvidence())).toEqual({
      outcome: "pass",
      rationale: "SurfaceContract: the CLI, schema and action surface is unchanged since 0.3.0.",
    })
  })
  it("fails when the changesets declare less than the surface change needs, naming each change", () => {
    const r = evaluateSurfacePolicy(
      getEvidence({
        changes: [BREAKING],
        requiredLevel: "minor",
        minimumRequiredVersion: "0.4.0",
        changesets: { changesetCount: 1, declaredLevel: "patch", satisfied: false },
      }),
    )
    expect(r.outcome).toBe("fail")
    expect(r.rationale).toBe(
      [
        "SurfaceContract: the CLI, schema or action surface changed since 0.3.0:",
        "- [breaking] `x` no longer documents --a. (cli:x:--a)",
        "",
        "Release level: 1 changeset(s) declare `patch`; the surface change requires `minor`.",
        "Run `npx changeset add` and declare a `minor` bump for this change, so Changesets bumps the version correctly.",
      ].join("\n"),
    )
  })
  it("passes when the declaration is enough, listing the changes and the minimum version", () => {
    const r = evaluateSurfacePolicy(
      getEvidence({
        changes: [{ ...BREAKING, impact: "compatible", explanation: "added" }],
        requiredLevel: "patch",
        minimumRequiredVersion: "0.3.1",
        changesets: { changesetCount: 2, declaredLevel: "minor", satisfied: true },
      }),
    )
    expect(r.outcome).toBe("pass")
    expect(r.rationale).toBe(
      [
        "SurfaceContract: the CLI, schema or action surface changed since 0.3.0:",
        "- [compatible] added (cli:x:--a)",
        "",
        "Release level: 2 changeset(s) declare `minor`; the surface change requires `patch`.",
        "Minimum required version if released now: 0.3.1.",
      ].join("\n"),
    )
  })
})

describe("evaluateSurfacePolicy (version wording)", () => {
  it("names the baseline version when nothing changed, and the minimum version when it passes", () => {
    expect(evaluateSurfacePolicy(getEvidence({ baselineVersion: "1.4.0" })).rationale).toContain(
      "since 1.4.0.",
    )
    const r = evaluateSurfacePolicy(
      getEvidence({
        changes: [BREAKING],
        baselineVersion: "1.4.0",
        minimumRequiredVersion: "1.5.0",
        requiredLevel: "minor",
      }),
    )
    expect(r.rationale).toContain("changed since 1.4.0:")
    expect(r.rationale).toContain("Minimum required version if released now: 1.5.0.")
  })
})

describe("createSurfaceContractCheck", () => {
  it("runs the bundled script under tsx and asks for JSON", () => {
    const check = createSurfaceContractCheck()
    const run = check.run as readonly string[]
    expect(run[0]).toBe("tsx")
    expect(run[1]).toMatch(/scripts[\\/]surface-contract[\\/]run\.ts$/)
    expect(run).toHaveLength(2)
    expect(check.output).toEqual({ format: "json" })
  })
  it("judges the evidence the script printed", async () => {
    const r = await createSurfaceContractCheck().policy(
      makeContext(makeJsonResult(getEvidence({ status: "no-surface" }))),
    )
    expect(r.outcome).toBe("pass")
  })
  it("names the check when the script did not run to completion", async () => {
    const r = await createSurfaceContractCheck().policy(
      makeContext(makeResult({ status: "spawn_error", spawnError: "boom" })),
    )
    expect(r.outcome).toBe("fail")
    expect(r.rationale).toContain("the surface-contract check could not be spawned")
  })
  it("fails closed with no output to show when the script printed nothing", async () => {
    const r = await createSurfaceContractCheck().policy(makeContext(makeResult({ stdout: "" })))
    expect(r.rationale).toBe(
      "SurfaceContract: check output could not be parsed as JSON. Run `npx tsx scripts/surface-contract/run.ts` by hand to see its output. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.",
    )
  })
  it("fails closed, with its own name, on output that is not JSON", async () => {
    const r = await createSurfaceContractCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(r.outcome).toBe("fail")
    expect(r.rationale).toBe(
      "SurfaceContract: check output could not be parsed as JSON. Run `npx tsx scripts/surface-contract/run.ts` by hand to see its output. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
  })
})
