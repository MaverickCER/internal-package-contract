import { describe, expect, it } from "vitest"
import { BRANCH_PROTECTION_CHECK, createBranchProtection } from "../checks/branch-protection.js"
import { makeContext, makeJsonResult, makeResult, getUnexcepted } from "./support.js"

describe("branch-protection", () => {
  it("fails when gh terminated abnormally, naming gh (not a blank tool name) in the rationale", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: "gh did not run to completion (status: timed_out).",
    })
  })

  it("fails, appending printed output, when the check script's own output could not be parsed as JSON", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeResult({
          output: { format: "json", success: false, error: "bad" },
          stdout: "raw gh output",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Branch protection: gh output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nraw gh output",
    })
  })

  it("warns (not fails) when gh CLI is not installed", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: false,
          error: "gh CLI not found; install it to check GitHub branch protection.",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale: getUnexcepted(
        "environment:BranchProtection:gh-unavailable",
        "Branch protection: gh CLI not found; install it to check GitHub branch protection.",
      ),
    })
  })

  it("warns (not fails) when gh CLI is not authenticated", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: false,
          error:
            "gh CLI is not authenticated; run `gh auth login` to check GitHub branch protection.",
        }),
      ),
    )
    expect(result.outcome).toBe("warn")
  })

  it("warns (not fails) when the origin remote is not a recognizable GitHub URL", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: false,
          error: "could not resolve a GitHub owner/repo from `git remote get-url origin`.",
        }),
      ),
    )
    expect(result.outcome).toBe("warn")
  })

  it("fails, naming every missing rule, when the default branch has no protection at all", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          owner: "MaverickCER",
          repo: "data-cap",
          defaultBranch: "main",
          hasDeletion: false,
          hasNonFastForward: false,
          hasPullRequest: false,
          hasRequiredStatusChecks: false,
          requiredChecks: [],
          requiresThreadResolution: false,
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Branch protection: MaverickCER/data-cap's default branch (main) is missing deletion protection and a pull-request-required rule and force-push protection and a required-status-checks rule and required review-thread resolution. Run `internal-package-contract init` to configure it.",
    })
  })

  it("fails, naming only the specific missing rule, when protection is partial", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          owner: "MaverickCER",
          repo: "env-cap",
          defaultBranch: "main",
          hasDeletion: true,
          hasNonFastForward: true,
          hasPullRequest: false,
          hasRequiredStatusChecks: true,
          requiredChecks: ["contract"],
          strictStatusChecks: true,
          requiresThreadResolution: true,
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Branch protection: MaverickCER/env-cap's default branch (main) is missing a pull-request-required rule. Run `internal-package-contract init` to configure it.",
    })
  })

  it("passes when deletion, force-push, and pull-request rules are all present", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          owner: "MaverickCER",
          repo: "internal-package-contract",
          defaultBranch: "main",
          hasDeletion: true,
          hasNonFastForward: true,
          hasPullRequest: true,
          hasRequiredStatusChecks: true,
          requiredChecks: ["contract"],
          strictStatusChecks: true,
          requiresThreadResolution: true,
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        'Branch protection: MaverickCER/internal-package-contract\'s default branch (main) blocks deletion, force-pushes, and merging without a PR, and requires the "contract" check (strict) and resolved review threads.',
    })
  })

  const protectedStatus = {
    ok: true,
    owner: "MaverickCER",
    repo: "data-cap",
    defaultBranch: "main",
    hasDeletion: true,
    hasNonFastForward: true,
    hasPullRequest: true,
    hasRequiredStatusChecks: true,
    requiredChecks: ["contract"],
    strictStatusChecks: true,
    requiresThreadResolution: true,
  }

  it("fails when the ruleset has no required-status-checks rule (a red CI run could be merged)", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({ ...protectedStatus, hasRequiredStatusChecks: false, requiredChecks: [] }),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("a required-status-checks rule")
  })

  it("fails when required status checks exist but do not include the contract job", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...protectedStatus, requiredChecks: ["lint"] })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain('the "contract" check among its required status checks')
  })

  it("fails when the required checks are not strict (a stale branch could merge with checks that ran on something else)", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...protectedStatus, strictStatusChecks: false })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "strict status checks (a branch up to date with its base before it merges)",
    )
    expect(result.rationale).not.toContain("among its required status checks")
  })

  it("names both the missing contract check and the missing strictness when both are absent", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({ ...protectedStatus, requiredChecks: ["lint"], strictStatusChecks: false }),
      ),
    )
    expect(result.rationale).toContain(
      'the "contract" check among its required status checks and strict status checks',
    )
  })

  it("fails when review threads need not be resolved", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...protectedStatus, requiresThreadResolution: false })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("required review-thread resolution")
  })

  it("requires the aggregate `required` check only where the package's CI defines that job", async () => {
    const withAggregate = { ...protectedStatus, aggregateWorkflow: ".github/workflows/ci.yml" }
    const missing = await BRANCH_PROTECTION_CHECK.policy(makeContext(makeJsonResult(withAggregate)))
    expect(missing).toEqual({
      outcome: "fail",
      rationale:
        'Branch protection: MaverickCER/data-cap\'s default branch (main) is missing the "required" check among its required status checks (.github/workflows/ci.yml defines that job). Run `internal-package-contract init` to configure it.',
    })
    const both = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...withAggregate, requiredChecks: ["contract", "required"] })),
    )
    expect(both).toEqual({
      outcome: "pass",
      rationale:
        'Branch protection: MaverickCER/data-cap\'s default branch (main) blocks deletion, force-pushes, and merging without a PR, and requires the "contract" and "required" checks (strict) and resolved review threads.',
    })
    // Without such a job, `contract` alone passes, whether the field is null or absent (an older script).
    for (const status of [{ ...protectedStatus, aggregateWorkflow: null }, protectedStatus])
      expect(
        (await BRANCH_PROTECTION_CHECK.policy(makeContext(makeJsonResult(status)))).outcome,
      ).toBe("pass")
    // With no required-status-checks rule at all, that rule is what is named missing.
    const noRule = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(
        makeJsonResult({ ...withAggregate, hasRequiredStatusChecks: false, requiredChecks: [] }),
      ),
    )
    expect(noRule.rationale).not.toContain('"required" check')
  })

  it("accepts a repository's own differently-named CI job when configured", async () => {
    const custom = createBranchProtection("self-check")
    const ok = await custom.policy(
      makeContext(makeJsonResult({ ...protectedStatus, requiredChecks: ["self-check"] })),
    )
    expect(ok.outcome).toBe("pass")
    const bad = await custom.policy(makeContext(makeJsonResult(protectedStatus)))
    expect(bad.outcome).toBe("fail")
  })

  it("fails, and says what to do, when there is no CODEOWNERS file", async () => {
    const result = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...protectedStatus, hasCodeOwners: false })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("is missing a CODEOWNERS file")
    expect(result.rationale).toContain("internal-package-contract init")
    const present = await BRANCH_PROTECTION_CHECK.policy(
      makeContext(makeJsonResult({ ...protectedStatus, hasCodeOwners: true })),
    )
    expect(present.outcome).toBe("pass")
  })
})
