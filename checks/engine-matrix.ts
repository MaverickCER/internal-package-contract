// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `EngineMatrix`: a workflow tests exactly the minimum Node.js that `engines.node` promises.
 *
 * Reads: package.json and every `.github/workflows/*.yml`, through `scripts/check-engines.mjs` and
 * `scripts/engines/validate.mjs`.
 *
 * Fails when a published package declares no `engines.node`. Fails when it declares a range no exact
 * minimum can be read from, such as one with no lower bound. Fails when no workflow runs on exactly the
 * declared minimum: `>=22.12.0` needs 22.12.0, and a line such as `22.x`, which runs the newest 22, does
 * not count. The template's node-floor job counts, because it reads the minimum from engines.node and
 * sets up that version. Never warns. Passes for a private package, which makes no promise.
 *
 * Exceptions: none. Keep the template's node-floor job, or set the exact minimum as a test job's
 * `node-version`.
 *
 * Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out:
 * this package is private.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-engines.mjs")

interface EngineReport {
  readonly ok: boolean
  readonly state: "exempt" | "ok" | "no-engines" | "unreadable" | "untested"
  readonly minimum?: string
  readonly tested?: readonly string[]
  readonly nodeFloorJob?: boolean
}

/** @returns the `EngineMatrix` check. */
export function createEngineMatrixCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<EngineReport>(result, "check-engines", "EngineMatrix:")
      if (!envelope.ok) return envelope.result
      const { state, minimum = "", tested = [], nodeFloorJob = false } = envelope.value
      switch (state) {
        case "exempt":
          return {
            outcome: "pass",
            rationale: "EngineMatrix: this package is private, so it promises no Node.js version.",
          }
        case "ok":
          return {
            outcome: "pass",
            rationale: `EngineMatrix: a workflow tests the declared minimum, exactly Node.js ${minimum} (${nodeFloorJob ? "the node-floor job reads it from engines.node" : `pinned: ${tested.join(", ")}`}).`,
          }
        case "no-engines":
          return {
            outcome: "fail",
            rationale:
              'EngineMatrix: package.json declares no `engines.node`, so there is no supported minimum to test. Add one, for example "node": ">=22".',
          }
        case "unreadable":
          return {
            outcome: "fail",
            rationale:
              "EngineMatrix: `engines.node` is not a range this check can read an exact minimum from. Use a form with a lower bound, such as `>=22.12.0` or `^22.12.0 || >=24`.",
          }
        default:
          return {
            outcome: "fail",
            rationale: `EngineMatrix: package.json promises Node.js ${minimum} and up, but no workflow runs on exactly Node.js ${minimum} (exact versions in workflows: ${tested.length === 0 ? "none" : tested.join(", ")}). A line such as 22.x runs the newest 22, not the floor. Add the template's node-floor job, or set \`node-version: ${minimum}\` in a test job.`,
          }
      }
    },
  }
}
