// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 2 for declared limits: `listLimitCases` checks each limit at its value and one past it, and
 * `findLimitsIndexProblem` checks that every limit has such a test.
 *
 * Lifted from a package's own limit boundary tests.
 */
import type { Case, CaseResult } from "../types.js"
import {
  describeThrown,
  getGuarded,
  measure,
  settle,
  capturePrototypes,
  type Outcome,
} from "./util.js"

const SOURCES = ["CWE-770", "CWE-400", "CWE-1284"] as const

/** One limit, with an input at it and an input one past it. */
export interface LimitSpec {
  /** The limit's name, such as `"maxFields"`. It becomes part of the case id. */
  readonly name: string
  /** An input exactly at the limit. It must be accepted. */
  readonly at: unknown
  /** An input one past the limit. It must be refused. */
  readonly past: unknown
  /** Says whether an outcome is the package's refusal for this limit (a thrown input error, an `input-too-large` reason). */
  getIsRefusal(outcome: Outcome): boolean
}

/** What `listLimitCases` takes. */
export interface LimitCasesOptions {
  /** The limits to test. */
  readonly limits: readonly LimitSpec[]
  /** Runs the package on one input, with the limit set so the inputs stay small. It may return a promise. */
  run(input: unknown): unknown
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 10,000. */
  readonly settleMs?: number
}

/**
 * One case for each limit. The input at the limit must not be refused. The input one past it must be refused.
 * A refusal is whatever `getIsRefusal` says it is, so the package keeps its own error shape (a throw, a reason code
 * or a `[data, error]` pair).
 *
 * @param options - the limits and the call.
 * @returns one case for each limit, in the category `resource-exhaustion`.
 * @example
 * ```ts
 * listLimitCases({
 *   run: (input) => parse(input as string, { maxLength: 8 }),
 *   limits: [{ name: "maxLength", at: "x".repeat(8), past: "x".repeat(9), getIsRefusal: (o) => o.threw }],
 * })
 * ```
 */
export function listLimitCases(options: LimitCasesOptions): Case[] {
  const guard = options.settleMs ?? 10_000
  return options.limits.map((limit) => ({
    id: `resource-exhaustion/limit-${limit.name}`,
    category: "resource-exhaustion" as const,
    sources: SOURCES,
    run: () =>
      getGuarded(async (): Promise<CaseResult> => {
        const snapshot = capturePrototypes()
        try {
          const at = await settle(
            measure(() => options.run(limit.at)),
            guard,
          )
          if (limit.getIsRefusal(at))
            return {
              ok: false,
              observed: `${limit.name}: the input exactly at the limit was refused${at.threw ? ` (${describeThrown(at.thrown)})` : ""}`,
              fix: `The limit is off by one: accept a value equal to ${limit.name}, and refuse only values greater than it. Or fix the \`at\` input.`,
            }
          const past = await settle(
            measure(() => options.run(limit.past)),
            guard,
          )
          if (!limit.getIsRefusal(past))
            return {
              ok: false,
              observed: `${limit.name}: the input one past the limit was ${past.threw ? `thrown as ${describeThrown(past.thrown)}, not the package's refusal` : "accepted"}`,
              fix: `Enforce ${limit.name} before the work it bounds, and refuse with the documented refusal. Or fix the \`past\` input so it is exactly one past the limit.`,
            }
          return { ok: true }
        } finally {
          snapshot.restore()
        }
      }),
  }))
}

/**
 * @param defaultsTable - the package's table of limit defaults, such as `DEFAULT_LIMITS`. Only its keys are read.
 * @param testedNames - the limit names that have a boundary test, from `listLimitCases` or from other test files.
 * @returns one problem for each limit with no boundary test, and one for each tested name the table does not
 *   declare. Empty when the two lists agree.
 * @example
 * ```ts
 * findLimitsIndexProblem({ maxFields: 3, maxDepth: 4 }, ["maxFields"])
 * // ["Limit \"maxDepth\" has no boundary test. …"]
 * ```
 */
export function findLimitsIndexProblem(
  defaultsTable: Readonly<Record<string, unknown>>,
  testedNames: Iterable<string>,
): string[] {
  const tested = new Set(testedNames)
  const declared = Object.keys(defaultsTable)
  const problems: string[] = []
  for (const name of declared.sort())
    if (!tested.has(name))
      problems.push(
        `Limit "${name}" has no boundary test. Add a limitCases entry with an input at the limit and one past it, or name the test file that covers it.`,
      )
  for (const name of [...tested].sort())
    if (!Object.hasOwn(defaultsTable, name))
      problems.push(
        `A boundary test names "${name}", which the defaults table does not declare. Remove it or add the limit.`,
      )
  return problems
}
