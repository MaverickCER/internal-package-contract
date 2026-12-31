// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The registry for "this check could not run here", and the `judgeDegradation` helper behind it. A check
 * calls `judgeDegradation` when it never got to look at its subject: no Chrome, no `gh`, no Socket key, an
 * unreachable link host.
 *
 * Reads: `.repo-contract/exceptions/environment.json`, once per degraded verdict.
 *
 * `judgeDegradation` always returns a `warn`, led by a marker the run loop and the report read. With a
 * complete, unexpired record `environment:<Check>:<code>` the result's class is `not-evaluated`.
 * Without one the class is `unexcepted` and the rationale names the id to add. Under `--strict`,
 * the CI default, an unexcepted result fails the run (`scripts/contract-run.mjs`). A registry that
 * cannot be loaded is a `fail`. When one run degraded for several codes, every code needs a record.
 *
 * A record needs `check` and `code` fields, a non-blank `justification`, the version 2 fields, and
 * an `expires` that has not passed. The codes each check can report are listed in EXCEPTIONS.md.
 *
 * Example record:
 *
 * ```json
 * {
 *   "exceptions": [
 *     {
 *       "id": "environment:CodeRabbit:not-applicable",
 *       "version": 2,
 *       "justification": "CodeRabbit reviews pull requests as a GitHub App; its CLI is not installed in CI.",
 *       "check": "CodeRabbit",
 *       "code": "not-applicable",
 *       "ruleBroken": "CodeRabbit findings must be addressed or recorded before merge.",
 *       "attempted": "Installing the CLI in the workflow needs a CodeRabbit API key we do not issue to CI.",
 *       "constraint": "The CLI reviews uncommitted edits locally; in CI the review is the GitHub App's.",
 *       "whyPreferable": "Branch protection requires resolved review threads, so the App's findings still block a merge.",
 *       "residualRisk": "A finding the App never raised is not seen; the same is true of any reviewer.",
 *       "revisitWhen": "CodeRabbit ships a CI mode for the CLI, or the App is uninstalled.",
 *       "expires": ""
 *     }
 *   ]
 * }
 * ```
 */
import path from "node:path"
import { loadExceptionRegistry } from "repo-contract/helpers"
import type { ExceptionRecordCore, StandardSchemaV1 } from "repo-contract/helpers"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { NOT_EVALUATED_ACCEPTED, NOT_EVALUATED_UNEXCEPTED } from "../scripts/contract-report.mjs"
import {
  EXCEPTION_V2_FIELD_KEYS,
  getIsExpired,
  getIsValidNonEmptyStringField,
  validateExceptionRegistry,
} from "./exception-record.js"
import type { ExceptionRegistrySchema, ExceptionV2Fields } from "./exception-record.js"

/** Where a repository records the degradations it accepts. */
export const ENVIRONMENT_REGISTRY_RELATIVE_PATH = ".repo-contract/exceptions/environment.json"

/** One `.repo-contract/exceptions/environment.json` record. */
export interface EnvironmentExceptionRecord extends Partial<ExceptionV2Fields> {
  readonly id: string
  readonly version: 1 | 2
  readonly justification: string
  readonly check: string
  readonly code: string
}

/**
 * `environment:<Check>:<code>`: the check and the machine-readable reason it could not run.
 * @param check - The check's id, e.g. `"CodeRabbit"`.
 * @param code - Why it could not run, e.g. `"ci"` or `"no-chrome"`.
 * @returns The record id that accepts this degradation.
 */
export function deriveEnvironmentExceptionId(check: string, code: string): string {
  return `environment:${check}:${code}`
}

/** @internal Exported for direct unit coverage. */
export const ENVIRONMENT_EXCEPTION_SCHEMA: ExceptionRegistrySchema<EnvironmentExceptionRecord> = {
  namespace: "environment:",
  metadataKeys: ["check", "code"],
  validateRecord(core: ExceptionRecordCore, raw, index, errors) {
    const at = `exceptions[${String(index)}]`
    const { check, code } = raw
    const checkValid = getIsValidNonEmptyStringField(check, `${at}.check`, errors)
    const codeValid = getIsValidNonEmptyStringField(code, `${at}.code`, errors)
    if (!checkValid || !codeValid) return undefined
    const derived = deriveEnvironmentExceptionId(check, code)
    if (derived !== core.id) {
      errors.push(
        `${at}.id ${JSON.stringify(core.id)} does not match the id derived from its own check and code (${JSON.stringify(derived)}). Set the id to the derived one.`,
      )
      return undefined
    }
    return { id: core.id, version: 1, justification: core.justification, check, code }
  },
}

const REGISTRY_SCHEMA: StandardSchemaV1<unknown, readonly EnvironmentExceptionRecord[]> = {
  "~standard": {
    version: 1,
    vendor: "internal-package-contract",
    validate: (value: unknown) => {
      const result = validateExceptionRegistry(value, ENVIRONMENT_EXCEPTION_SCHEMA)
      return result.ok
        ? { value: result.records }
        : { issues: result.errors.map((message) => ({ message })) }
    },
  },
}

/**
 * What is missing from `record` for it to count as an accepted exception: an empty list means it
 * is complete and unexpired.
 * @param record - The registry record.
 * @param now - The clock `expires` is compared against.
 * @returns The names of the problems, in a stable order.
 */
export function listIncompleteFields(
  record: { readonly justification: string } & Partial<ExceptionV2Fields>,
  now: Date,
): string[] {
  const flat = record as unknown as Record<string, unknown>
  const missing: string[] = []
  if (record.justification.trim() === "") missing.push("justification")
  for (const key of EXCEPTION_V2_FIELD_KEYS) {
    const value = flat[key]
    if (typeof value !== "string" || value.trim() === "") missing.push(key)
  }
  // Stryker disable next-line ConditionalExpression: `getIsExpired` is false for anything that is not a date string, so the type check only narrows the type
  if (typeof record.expires === "string" && getIsExpired(record.expires, now)) {
    missing.push(`expires (${record.expires} has passed)`)
  }
  return missing
}

/**
 * Records that a check could not evaluate its subject, and says whether that is accepted.
 * @param input - What could not run.
 * @param input.check - The check's id, e.g. `"CodeRabbit"`.
 * @param input.code - A short, stable reason code, e.g. `"ci"` or `"no-chrome"`. Pass `codes`
 *   instead when one run degraded for several independent reasons, such as every unreachable URL.
 *   The result counts as accepted only when all of them are.
 * @param input.rationale - The human-readable reason, including what to do to enable the check.
 * @param input.cwd - The repository root; defaults to the working directory.
 * @param input.now - The clock; defaults to now.
 * @returns A `warn` whose rationale starts with the accepted or unexcepted marker, or a `fail`
 *   when the registry itself is malformed.
 */
export async function judgeDegradation(input: {
  readonly check: string
  readonly code?: string
  readonly codes?: readonly string[]
  readonly rationale: string
  readonly cwd?: string
  readonly now?: Date
}): Promise<PolicyResult> {
  const codes = input.codes ?? (input.code === undefined ? [] : [input.code])
  const ids = codes.map((code) => deriveEnvironmentExceptionId(input.check, code))
  const loaded = await loadExceptionRegistry({
    path: path.join(input.cwd ?? process.cwd(), ENVIRONMENT_REGISTRY_RELATIVE_PATH),
    schema: REGISTRY_SCHEMA,
  })
  if (!loaded.ok) {
    return {
      outcome: "fail",
      rationale: [
        `${ENVIRONMENT_REGISTRY_RELATIVE_PATH} failed to load, so "${input.check} could not run" cannot be judged. Fix each error:`,
        ...loaded.errors.map((error) => `- ${error}`),
      ].join("\n"),
    }
  }
  const byId = new Map(loaded.records.map((record) => [record.id, record]))
  const now = input.now ?? new Date()
  const unaccepted: string[] = []
  for (const id of ids) {
    const record = byId.get(id)
    if (record === undefined) {
      unaccepted.push(`${id} (no record)`)
      continue
    }
    const missing = listIncompleteFields(record, now)
    if (missing.length > 0) unaccepted.push(`${id} (missing: ${missing.join(", ")})`)
  }
  if (unaccepted.length > 0) {
    return {
      outcome: "warn",
      rationale: `${NOT_EVALUATED_UNEXCEPTED}; add or complete in ${ENVIRONMENT_REGISTRY_RELATIVE_PATH}: ${unaccepted.join("; ")}): ${input.rationale}`,
    }
  }
  return {
    outcome: "warn",
    rationale: `${NOT_EVALUATED_ACCEPTED} ${ids.join(", ")}): ${input.rationale} Delete the record when the cause is fixed.`,
  }
}

/** The degradation code of a check stopped at its time limit: `environment:<Check>:timeout`. */
export const TIMEOUT_CODE = "timeout"

/**
 * Gives a check a time limit. A run stopped at it says nothing about the check's subject, so it is a degradation
 * with the code {@link TIMEOUT_CODE}, like any other "could not run here": a warning locally, a failure under
 * `--strict` until a record accepts it. Any other result goes to the check's own policy.
 * @param id - The check's id, e.g. `"SecurityDeps"`.
 * @param definition - The check.
 * @param timeoutMs - The longest it may run, in milliseconds.
 * @returns The check with `timeoutMs` set and its policy wrapped.
 */
export function wrapWithTimeLimit(
  id: string,
  definition: CheckDefinitionConfig,
  timeoutMs: number,
): CheckDefinitionConfig {
  return {
    ...definition,
    timeoutMs,
    policy: async (context: Parameters<CheckDefinitionConfig["policy"]>[0]) =>
      context.result.status === "timed_out"
        ? judgeDegradation({
            check: id,
            code: TIMEOUT_CODE,
            rationale: `${id} ran for its limit of ${String(timeoutMs / 60_000)} minutes and was stopped. Check that this machine can reach the service it calls (SECURITY.md, "Outbound connections"), then run it again. A repository that needs longer sets a larger timeoutMs with createCheckWithEvidence (docs/customizing.md, "Customizing a check").`,
          })
        : definition.policy(context),
  }
}
