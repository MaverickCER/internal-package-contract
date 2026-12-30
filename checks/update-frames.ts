// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `UpdateFrames`: no dependency the package ships is past the update time frames SECURITY.md states.
 *
 * Reads: package.json `dependencies`, their installed versions in package-lock.json, the release dates the npm
 * registry gives, the Actions pinned in `.github/workflows` with the release dates GitHub gives (through `gh`),
 * and `.repo-contract/declined-updates.json`, through `scripts/check-update-frames.mjs`. The rule is
 * `scripts/update-frames.mjs`: a patch or minor of the installed major within 90 days of its release, a newer
 * major within 180 days unless it is declined with a reason. An Action counts as a dependency named `owner/repo`;
 * its release is the one in the comment after its commit pin (`# v4.1.0`).
 *
 * Fails on each dependency past a frame, naming the release and what to run. A dependency installed from git, a
 * file or another registry has no release dates on the npm registry; it is named in the result and not judged.
 * Degrades as
 * `UpdateFrames:lookup` when the registry cannot be asked, which fails a `--strict` run until a record accepts it.
 *
 * Optional: a package turns it on by name. IPC's own self-contract runs it.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { judgeDegradation, wrapWithTimeLimit } from "./environment-exceptions.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-update-frames.mjs")

type ToolResult =
  | {
      readonly ok: true
      readonly problems: readonly string[]
      readonly outside?: readonly string[]
      /** GitHub Actions with no release date to measure: no release in the pin's comment, or none on GitHub. */
      readonly unjudgedActions?: readonly string[]
    }
  | { readonly ok: false; readonly error: string }

/** The whole check: one npm lookup per shipped dependency, 4 at a time, each stopped after 2 minutes. */
const TIME_LIMIT_MS = 10 * 60_000

/** The degradation code when the registry could not be asked. */
export const LOOKUP_CODE = "lookup"

/** @returns the `UpdateFrames` check. */
export function createUpdateFramesCheck(): CheckDefinitionConfig {
  return wrapWithTimeLimit(
    "UpdateFrames",
    {
      run: ["node", SCRIPT_PATH],
      output: { format: "json" },
      policy: async ({ result }): Promise<PolicyResult> => {
        const envelope = parseToolEnvelope<ToolResult>(
          result,
          "check-update-frames",
          "Update frames: scripts/check-update-frames.mjs",
        )
        if (!envelope.ok) return envelope.result
        const report = envelope.value
        if (!report.ok) {
          return judgeDegradation({
            check: "UpdateFrames",
            code: LOOKUP_CODE,
            rationale: `Update frames: ${report.error}`,
          })
        }
        const outside = report.outside ?? []
        const actions = report.unjudgedActions ?? []
        const notJudged =
          (outside.length === 0
            ? ""
            : ` Not judged, since they are installed from outside the npm registry and have no release dates there: ${outside.join(", ")}.`) +
          (actions.length === 0
            ? ""
            : ` GitHub Actions not judged, since there is no release date to measure: ${actions.join("; ")}.`)
        if (report.problems.length === 0) {
          return {
            outcome: "pass",
            rationale: `Update frames: every shipped dependency is within its update time frame.${notJudged}`,
          }
        }
        return {
          outcome: "fail",
          rationale: [
            `Update frames: ${String(report.problems.length)} shipped dependency problem(s). Fix each one:`,
            ...report.problems.map((problem) => `- ${problem}`),
            ...(notJudged === "" ? [] : [notJudged.trim()]),
          ].join("\n"),
        }
      },
    },
    TIME_LIMIT_MS,
  )
}
