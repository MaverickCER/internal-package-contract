// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `BehaviorChanges`: a branch that changes what an existing test expects says so in a changeset. `ApiContract` and
 * `SurfaceContract` see a type, an export or a command that changes. A function that returns something else behind the
 * same type is a breaking change neither can see; the test that expected the old result can.
 *
 * Reads: the test files (`*.test.*`, `*.spec.*`) and snapshots (`*.snap`) the branch changed, now and at the commit where
 * it left the base branch (`origin/$GITHUB_BASE_REF`, else `origin/main`), and the changesets it added or edited. An
 * expectation is an `expect(…)` or `assert…(…)` chain, the table of an `.each`, or a snapshot entry
 * (`scripts/behavior-changes.mjs`). A new test, a new title over the same expectations, and a change of layout or
 * comments count as no change. A test that is removed or skipped counts as one.
 *
 * Fails when an expectation is gone or reads differently and no changeset of the branch has a line that starts:
 * - `Behavior change:`, with what a user sees now. The changesets must then declare a breaking bump: `minor` below
 *   1.0.0, `major` from there on;
 * - `Behavior unchanged:`, with why the tests changed when the package did not.
 *
 * A clone that does not hold the base branch has nothing to compare: a degradation, `BehaviorChanges:no-base`, which
 * warns locally and fails under `--strict`.
 *
 * A behavior no test covers is not seen; `Coverage` and `Mutation` keep that part small. An input that changes while the
 * expectation reads the same is not seen either.
 *
 * Exceptions: none. The line in the changeset is the record.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { getDeclaredLevelFromChangesets } from "../scripts/api-contract/changesets.js"
import type { BehaviorScan } from "../scripts/behavior-changes.mjs"
import { judgeDegradation } from "./environment-exceptions.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-behavior-changes.mjs")

/**
 * @param root - the package root.
 * @returns the bump a breaking change needs, and whether the pending changesets declare it.
 */
async function readBump(
  root: string,
): Promise<{ readonly needed: string; readonly declared: string; readonly isEnough: boolean }> {
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    readonly name: string
    readonly version?: string
  }
  const { declaredLevel } = await getDeclaredLevelFromChangesets(root, manifest.name)
  const needed = String(manifest.version).startsWith("0.") ? "minor" : "major"
  return {
    needed,
    declared: declaredLevel,
    isEnough: declaredLevel === needed || declaredLevel === "major",
  }
}

/** @returns the `BehaviorChanges` check. */
export function createBehaviorChangesCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<{ readonly ok: true } & BehaviorScan>(
        result,
        "check-behavior-changes",
        "BehaviorChanges:",
      )
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (report.state === "no-base") {
        return judgeDegradation({
          check: "BehaviorChanges",
          code: "no-base",
          rationale: `this clone does not hold ${report.base}, so no test was compared. Run \`git fetch origin\`, or check out with \`fetch-depth: 0\` in CI.`,
        })
      }
      const { files, lost, statements } = report
      if (lost.length === 0) {
        return {
          outcome: "pass",
          rationale: `BehaviorChanges: every expectation of the tests that existed still stands (${String(files)} changed test file(s)).`,
        }
      }
      const summary = `BehaviorChanges: ${String(lost.length)} expectation(s) of existing tests are gone or changed`
      if (statements.includes("change")) {
        const bump = await readBump(process.cwd())
        return bump.isEnough
          ? {
              outcome: "pass",
              rationale: `${summary}, and a changeset says what a user sees now, with a ${bump.declared} bump.`,
            }
          : {
              outcome: "fail",
              rationale: `${summary}, and a changeset calls it a behavior change, but the changesets declare ${bump.declared}. A behavior change breaks its users. Set the bump to ${bump.needed} in the changeset.`,
            }
      }
      if (statements.includes("unchanged")) {
        return {
          outcome: "pass",
          rationale: `${summary}, and a changeset says why the behavior is unchanged.`,
        }
      }
      return {
        outcome: "fail",
        rationale: [
          `${summary}, and no changeset of this branch says what that means. Add a line to one: "Behavior change: <what a user sees now>", or "Behavior unchanged: <why the tests changed>".`,
          ...lost.map(({ file, test, expectation }) => `- ${file}: ${test}: ${expectation}`),
        ].join("\n"),
      }
    },
  }
}
