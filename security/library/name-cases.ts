// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 4 for names and ids: `listNameCases` applies Unicode traps to a package's declared names and to its ids.
 *
 * Lifted from a package's own Unicode name tests.
 */
import type { Case, CaseResult } from "../types.js"
import { IDENTITY_PAIRS, NAME_TRAPS } from "../corpora/names.js"
import {
  getIsDocumentedFailureByDefault,
  describeThrown,
  fingerprint,
  getGuarded,
  measure,
  settle,
  capturePrototypes,
  type Outcome,
} from "./util.js"

const SOURCES = [
  "CWE-176",
  "CWE-1007",
  "none: ASVS 5.0.0 has no item on Unicode normalization, confusables or bidirectional controls in names",
] as const

/** What `listNameCases` takes. */
export interface NameCasesOptions {
  /**
   * Declares a name, for a package that keeps declared names (resource types, actions, fields, roles) to a safe
   * alphabet. Every `NAME_TRAPS` text must be refused with the package's documented failure. Leave it out for a
   * package with no declared names.
   */
  declare?(name: string): unknown
  /**
   * Returns what the package makes of an id: the stored key, the lookup result or the decision, for a package that
   * compares ids by exact code points. For each `IDENTITY_PAIRS` pair the two answers must differ, so a look-alike or
   * decomposed id can only fail to match and never match someone else. A pair is also fine when both spellings are
   * refused with the documented failure. Leave it out for a package with no ids.
   */
  identify?(id: string): unknown
  /** Says whether a throw is the package's documented refusal. Default: `getIsDocumentedFailureByDefault`. */
  readonly getIsDocumentedFailure?: (outcome: Outcome) => boolean
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 10,000. */
  readonly settleMs?: number
}

/**
 * Two cases, one for each adapter given:
 *
 * - `unicode-encoding/names-declare`: each `NAME_TRAPS` text passed to `declare` must be refused.
 * - `unicode-encoding/names-identify`: each `IDENTITY_PAIRS` pair passed to `identify` must come out different.
 *
 * Ids are compared by exact code points here. A package that normalizes ids on purpose records the category
 * as skipped, with its reason.
 *
 * @param options - the adapters.
 * @returns the cases, in the category `unicode-encoding`.
 * @example
 * ```ts
 * listNameCases({
 *   declare: (name) => defineAccess({ resources: { [name]: { actions: { read: {} } } } }),
 *   identify: async (id) => (await decide(id)).outcome,
 * })
 * ```
 */
export function listNameCases(options: NameCasesOptions): Case[] {
  const documented = options.getIsDocumentedFailure ?? getIsDocumentedFailureByDefault
  const guard = options.settleMs ?? 10_000
  const cases: Case[] = []
  const declare = options.declare
  if (declare !== undefined)
    cases.push({
      id: "unicode-encoding/names-declare",
      category: "unicode-encoding",
      sources: SOURCES,
      run: () =>
        getGuarded(async (): Promise<CaseResult> => {
          const snapshot = capturePrototypes()
          try {
            for (const trap of NAME_TRAPS) {
              const outcome = await settle(
                measure(() => declare(trap.text)),
                guard,
              )
              if (!outcome.threw)
                return {
                  ok: false,
                  observed: `${trap.id}: a name with ${trap.why} was accepted`,
                  fix: "Check every declared name against an ASCII allowlist (such as /^[A-Za-z][A-Za-z0-9_]*$/) and throw the documented input error, naming the path.",
                }
              if (!documented(outcome))
                return {
                  ok: false,
                  observed: `${trap.id}: a name with ${trap.why} threw ${describeThrown(outcome.thrown)}, which the package does not document`,
                  fix: "Refuse the name with the package's documented input error, not an engine error.",
                }
            }
            return { ok: true }
          } finally {
            snapshot.restore()
          }
        }),
    })
  const identify = options.identify
  if (identify !== undefined)
    cases.push({
      id: "unicode-encoding/names-identify",
      category: "unicode-encoding",
      sources: SOURCES,
      run: () =>
        getGuarded(async (): Promise<CaseResult> => {
          const snapshot = capturePrototypes()
          try {
            for (const pair of IDENTITY_PAIRS) {
              const first = await settle(
                measure(() => identify(pair.a)),
                guard,
              )
              const second = await settle(
                measure(() => identify(pair.b)),
                guard,
              )
              for (const outcome of [first, second])
                if (outcome.threw && !documented(outcome))
                  return {
                    ok: false,
                    observed: `${pair.id}: threw ${describeThrown(outcome.thrown)}, which the package does not document`,
                    fix: "Refuse an id with the package's documented failure, or accept it as opaque text.",
                  }
              if (first.threw && second.threw) continue
              const a = first.threw
                ? `threw ${describeThrown(first.thrown)}`
                : fingerprint(first.value)
              const b = second.threw
                ? `threw ${describeThrown(second.thrown)}`
                : fingerprint(second.value)
              if (a === b)
                return {
                  ok: false,
                  observed: `${pair.id}: ${JSON.stringify(pair.a)} and ${JSON.stringify(pair.b)} both gave ${a.slice(0, 100)}, so two different ids are treated as one`,
                  fix: "Compare and store ids by exact code points. Do not normalize (NFC, NFKC), case-fold or strip characters from an id before it is used as a key.",
                }
            }
            return { ok: true }
          } finally {
            snapshot.restore()
          }
        }),
    })
  return cases
}
