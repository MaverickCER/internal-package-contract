// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The "not verified" result: the check looked, and an outside service did not answer. It is neither a pass nor a
 * fail. The run's summary counts it on its own ("N not verified"), report.json gives it its own class, and it does not
 * fail the run, under `--strict` included, so an outage elsewhere never turns a repository's badge red.
 *
 * It is narrow on purpose:
 * - Only the codes in {@link UNVERIFIED_CODES} exist, each naming an outside service that did not answer.
 * - Only the checks in {@link UNVERIFIED_CALLERS} may return it, each with its own codes. `test/unverified.test.ts`
 *   reads every call in `checks/` and fails on any other caller or code.
 * - In a release run (`IPC_RELEASE=1` in the env the consumer passes) it is a `fail`, so nothing is published on an
 *   answer nobody got.
 *
 * Reads: nothing. The caller passes the env; `process.env` is never read here.
 */
import type { PolicyResult } from "repo-contract"
import { NOT_VERIFIED } from "../scripts/contract-report.mjs"
import type { Env } from "./shared.js"

/** The reasons a check may leave its subject unverified, each an outside service that did not answer. */
export const UNVERIFIED_CODES = ["registry-unreachable", "rate-limited", "own-repository"] as const

/** One of {@link UNVERIFIED_CODES}. */
export type UnverifiedCode = (typeof UNVERIFIED_CODES)[number]

/** The checks that may return a "not verified" result, and the codes each may use. */
export const UNVERIFIED_CALLERS: Readonly<Record<string, readonly UnverifiedCode[]>> =
  Object.freeze({
    SiblingRanges: Object.freeze(["registry-unreachable"] as const),
    DocsLinks: Object.freeze(["rate-limited", "own-repository"] as const),
  })

/**
 * @param env - the environment the consumer passed to the checks.
 * @returns whether this run is a release: `IPC_RELEASE` is `"1"` in the passed env.
 */
export function getIsReleaseRun(env: Env): boolean {
  return env["IPC_RELEASE"] === "1"
}

/**
 * The result of a check whose subject an outside service left unanswered.
 * @param input - what was not verified, and for which check.
 * @param input.env - the environment the consumer passed; in a release run the result is a `fail`.
 * @param input.check - the check's id, such as `"SiblingRanges"`.
 * @param input.code - why it is not verified; one of {@link UNVERIFIED_CODES}.
 * @param input.rationale - what was not verified, and what to do about it.
 * @returns a result led by the not-verified marker, or a `fail` in a release run.
 */
export function createUnverifiedResult(input: {
  readonly env: Env
  readonly check: string
  readonly code: UnverifiedCode
  readonly rationale: string
}): PolicyResult {
  if (getIsReleaseRun(input.env)) {
    return {
      outcome: "fail",
      rationale: `${input.check}: ${input.code}. A release run (IPC_RELEASE=1) publishes nothing an outside service left unchecked: ${input.rationale} Run the release again once the service answers.`,
    }
  }
  return {
    outcome: "warn",
    rationale: `${NOT_VERIFIED}${input.code}): ${input.check}: ${input.rationale} Run the check again once the service answers; a release run fails on this.`,
  }
}
