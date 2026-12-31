// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `BenchmarkComplexity`: no benchmark group grew to a worse growth class than it had at the last
 * release without a person accepting it.
 *
 * Reads: the committed `benchmarks/<suite>/results.json` of the working tree and of the last
 * release tag, through `scripts/check-benchmark-complexity.mjs` and
 * `scripts/benchmark/complexity-scan.mjs`. When a group got worse, also
 * `.repo-contract/exceptions/benchmark-complexity.json`.
 *
 * Fails when a group's fitted class increased and no complete, unexpired record accepts that class
 * for that group. Fails when the registry cannot be loaded. Warns when a group's class could not be
 * determined, since that group is not checked. Passes with no committed results, or with no release
 * tag to compare with.
 *
 * Exceptions: a record with id `benchmark-complexity:<suite>:<group>:<class>`, the fields `suite`,
 * `group` and `to`, and the version 2 fields. The failing rationale names the exact id to add.
 *
 * Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out:
 * its benchmark results are not committed.
 *
 * Example record:
 *
 * ```json
 * {
 *   "exceptions": [
 *     {
 *       "id": "benchmark-complexity:performance-runtime:fn:parse:quadratic",
 *       "version": 2,
 *       "justification": "Parsing now compares every pair of declarations to report duplicates.",
 *       "suite": "performance-runtime",
 *       "group": "fn:parse",
 *       "to": "quadratic",
 *       "ruleBroken": "Parsing scales linearly with the number of declarations.",
 *       "attempted": "A hash-based duplicate check was prototyped and kept ordering bugs.",
 *       "constraint": "Declaration ordering must be preserved for the generated manifest.",
 *       "whyPreferable": "Real inputs stay small, where the pairwise check costs microseconds.",
 *       "residualRisk": "A generated schema with thousands of declarations would parse visibly slower.",
 *       "revisitWhen": "A large input is reported, or the ordering requirement changes.",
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
import {
  getClassRank,
  describeGain,
  gainExceptionId,
  judgeGains,
  REGISTRY_RELATIVE_PATH,
} from "../scripts/benchmark/complexity-gain.mjs"
import type { Gain } from "../scripts/benchmark/complexity-gain.mjs"
import { getIsValidNonEmptyStringField, validateExceptionRegistry } from "./exception-record.js"
import type { ExceptionRegistrySchema, ExceptionV2Fields } from "./exception-record.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-benchmark-complexity.mjs")

/** One `.repo-contract/exceptions/benchmark-complexity.json` record. */
export interface BenchmarkComplexityRecord extends Partial<ExceptionV2Fields> {
  readonly id: string
  readonly version: 1 | 2
  readonly justification: string
  readonly suite: string
  readonly group: string
  readonly to: string
}

/** @internal Exported for direct unit coverage. */
export const BENCHMARK_COMPLEXITY_SCHEMA: ExceptionRegistrySchema<BenchmarkComplexityRecord> = {
  namespace: "benchmark-complexity:",
  metadataKeys: ["suite", "group", "to"],
  validateRecord(core: ExceptionRecordCore, raw, index, errors) {
    const at = `exceptions[${String(index)}]`
    const { suite, group, to } = raw
    const suiteValid = getIsValidNonEmptyStringField(suite, `${at}.suite`, errors)
    const groupValid = getIsValidNonEmptyStringField(group, `${at}.group`, errors)
    const toValid = getIsValidNonEmptyStringField(to, `${at}.to`, errors)
    if (!suiteValid || !groupValid || !toValid) return undefined
    if (getClassRank(to) < 0) {
      errors.push(
        `${at}.to ${JSON.stringify(to)} is not a complexity class. Set it to one of the classes the suite declares.`,
      )
      return undefined
    }
    const derived = gainExceptionId(suite, group, to)
    if (derived !== core.id) {
      errors.push(
        `${at}.id ${JSON.stringify(core.id)} does not match the id derived from its own suite, group and class (${JSON.stringify(derived)}). Set the id to the derived one.`,
      )
      return undefined
    }
    return { id: core.id, version: 1, justification: core.justification, suite, group, to }
  },
}

const REGISTRY_SCHEMA: StandardSchemaV1<unknown, readonly BenchmarkComplexityRecord[]> = {
  "~standard": {
    version: 1,
    vendor: "internal-package-contract",
    validate: (value: unknown) => {
      const result = validateExceptionRegistry(value, BENCHMARK_COMPLEXITY_SCHEMA)
      return result.ok
        ? { value: result.records }
        : { issues: result.errors.map((message) => ({ message })) }
    },
  },
}

interface ScanReport {
  readonly ok: boolean
  readonly state: "none" | "no-baseline" | "compared"
  readonly tag: string | null
  readonly suites: readonly string[]
  readonly gains: readonly Gain[]
  readonly undetermined?: readonly {
    suite: string
    group: string
    variable?: string
    reason: string
  }[]
}

/**
 * @param input - Test seam: the clock and repository root the registry is read against.
 * @param input.cwd - The repository root; defaults to the working directory.
 * @param input.now - The clock `expires` is compared against; defaults to now.
 * @returns the `BenchmarkComplexity` check.
 */
export function createBenchmarkComplexityCheck(
  input: { readonly cwd?: string; readonly now?: Date } = {},
): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<ScanReport>(
        result,
        "check-benchmark-complexity",
        "BenchmarkComplexity:",
      )
      if (!envelope.ok) return envelope.result
      const { state, tag, suites, gains, undetermined = [] } = envelope.value
      // A group whose big-O could not be determined is unchecked, not known to be wrong. So it is
      // reported, never failed. A real failure below still leads.
      const unknown =
        undetermined.length === 0
          ? []
          : [
              `${String(undetermined.length)} benchmark group(s) have a big-O that could not be determined, so they are not checked against their documentation:`,
              ...undetermined.map(
                ({ suite, group, variable, reason }) =>
                  `- ${suite} / ${group}${variable === undefined ? "" : ` (varying ${variable})`}: ${reason}`,
              ),
            ]
      const warnIfUnknown = (rationale: string): PolicyResult =>
        unknown.length === 0
          ? { outcome: "pass", rationale }
          : {
              outcome: "warn",
              rationale: [
                rationale,
                "Fix the groups listed below so their big-O can be determined.",
                ...unknown,
              ].join("\n"),
            }
      if (state === "none") {
        return {
          outcome: "pass",
          rationale:
            "BenchmarkComplexity: this package has no committed benchmark results to compare.",
        }
      }
      if (state === "no-baseline") {
        return warnIfUnknown(
          "BenchmarkComplexity: no release tag exists yet, so there is no released complexity to compare with.",
        )
      }
      if (gains.length === 0) {
        return warnIfUnknown(
          `BenchmarkComplexity: no benchmark group got worse at big-O across ${String(suites.length)} suite(s) since ${String(tag)}.`,
        )
      }
      const loaded = await loadExceptionRegistry({
        path: path.join(input.cwd ?? process.cwd(), REGISTRY_RELATIVE_PATH),
        schema: REGISTRY_SCHEMA,
      })
      if (!loaded.ok) {
        return {
          outcome: "fail",
          rationale: [
            `BenchmarkComplexity: ${REGISTRY_RELATIVE_PATH} failed to load, so a complexity increase cannot be judged. Fix each error:`,
            ...loaded.errors.map((error) => `- ${error}`),
          ].join("\n"),
        }
      }
      const judged = judgeGains(
        gains,
        loaded.records as unknown as readonly Record<string, unknown>[],
        input.now ?? new Date(),
      )
      if (judged.unaccepted.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `BenchmarkComplexity: ${String(judged.unaccepted.length)} benchmark group(s) got worse at big-O since ${String(tag)} and no human has accepted it. Fix the regression, or review it and record the decision in ${REGISTRY_RELATIVE_PATH}:`,
            ...judged.unaccepted.map(
              ({ gain, id, reason }) =>
                `- ${describeGain(gain)}; add or complete ${id} (${reason})`,
            ),
            ...unknown,
          ].join("\n"),
        }
      }
      return warnIfUnknown(
        [
          `BenchmarkComplexity: ${String(judged.accepted.length)} complexity increase(s) since ${String(tag)}, each accepted by a reviewed record:`,
          ...judged.accepted.map(({ gain, id }) => `- ${describeGain(gain)} (${id})`),
        ].join("\n"),
      )
    },
  }
}
