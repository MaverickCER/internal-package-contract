// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The rule a `skip` reason must meet, and the check that every category is either run or skipped.
 *
 * A reason names why the category can't apply to the package, such as "No HTTP surface: the package
 * exports functions only." Words that defer the work instead of explaining it are refused.
 */
import { CATEGORY_IDS, type CategoryId, type Kit } from "./types.js"

/** The fewest characters a reason may have. */
export const MIN_REASON_LENGTH = 20

// Each matches a whole word, case-insensitively: a reason built on one of these defers the work.
const DEFERRING = [
  /\blater\b/iu,
  /\bnot yet\b/iu,
  /\btodo\b/iu,
  /\btbd\b/iu,
  /\bpending\b/iu,
  /\bn\/a\b/iu,
  /^\s*none\b/iu,
]

/**
 * @param reason - the text a package gave for skipping a category.
 * @returns why the reason is refused, or `undefined` when it is accepted.
 * @example
 * ```ts
 * findSkipReasonProblem("later") // "is shorter than 20 characters …"
 * findSkipReasonProblem("No HTTP surface: the package exports functions only.") // undefined
 * ```
 */
export function findSkipReasonProblem(reason: unknown): string | undefined {
  if (typeof reason !== "string")
    return "is not a string. Write one sentence saying why the category can't apply."
  const text = reason.trim()
  if (text.length < MIN_REASON_LENGTH)
    return `is shorter than ${String(MIN_REASON_LENGTH)} characters. Write one sentence saying why the category can't apply, such as "No HTTP surface: the package exports functions only."`
  if (DEFERRING.some((word) => word.test(text)))
    return "defers the work instead of saying why the category can't apply. Run the category's cases, or say what about the package rules it out."
  return undefined
}

/**
 * @param kit - the package's kit.
 * @returns one problem per category that is neither run nor validly skipped, per skip of an
 *   unknown category, and per category both run and skipped. Empty when the kit is complete.
 * @example
 * ```ts
 * listKitProblems({ cases: [], skip: {} }).length // 19
 * ```
 */
export function listKitProblems(kit: Kit): string[] {
  const problems: string[] = []
  const run = new Set<string>(kit.cases.map((c) => c.category))
  const skip: Readonly<Record<string, unknown>> = kit.skip ?? {}
  const skipped = new Set(Object.keys(skip))
  for (const id of CATEGORY_IDS) {
    const reason = Object.hasOwn(skip, id) ? skip[id] : undefined
    if (run.has(id) && skipped.has(id))
      problems.push(`"${id}" is both run and skipped. Remove its skip entry.`)
    else if (!run.has(id) && !skipped.has(id))
      problems.push(
        `"${id}" is neither run nor skipped. Add its cases, or add skip["${id}"] with the reason it can't apply.`,
      )
    else if (!run.has(id)) {
      const problem = findSkipReasonProblem(reason)
      if (problem !== undefined) problems.push(`The skip reason for "${id}" ${problem}`)
    }
  }
  for (const id of skipped)
    if (!(CATEGORY_IDS as readonly string[]).includes(id as CategoryId))
      problems.push(
        `skip["${id}"] names no kit category. The categories are: ${CATEGORY_IDS.join(", ")}.`,
      )
  return problems
}
