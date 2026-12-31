// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Categories 2 and 5 for a package that parses a small grammar: `listGrammarCases` runs `GRAMMAR_INJECTION_STRINGS`
 * and the grammar-shaped `SIZE_CASES` through the parser.
 *
 * Lifted from a package's own hostile grammar tests.
 */
import type { Case, CaseResult } from "../types.js"
import { GRAMMAR_INJECTION_STRINGS } from "../corpora/injection.js"
import { SIZE_CASES, buildSized } from "../corpora/size.js"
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

/** What `listGrammarCases` takes. */
export interface GrammarCasesOptions {
  /** Parses one text. It may return a promise. */
  parse(text: string): unknown
  /** Says whether a throw is the package's input error. Default: `getIsDocumentedFailureByDefault`. */
  readonly getIsDocumentedFailure?: (outcome: Outcome) => boolean
  /**
   * The names a parsed result uses. Each must appear in the text. Leave it out to check only that the parsed result
   * holds no `${`, `$(`, backtick or `*` the text did not hold.
   */
  readonly listNames?: (parsed: unknown) => readonly string[]
  /** The CPU time one parse may use, in milliseconds. Default 1,000. */
  readonly cpuMs?: number
  /** A wall-clock guard, in milliseconds, against a parse that never settles. Default 10,000. */
  readonly settleMs?: number
}

/**
 * Two cases. `output-injection/grammar-injection` parses each `GRAMMAR_INJECTION_STRINGS` text, and
 * `resource-exhaustion/grammar-size` parses the grammar-shaped `SIZE_CASES` (ids starting `grammar-`, and the
 * 100,000-character and 200,001-character texts). A text must either be refused with the package's input
 * error, or parse into no more than it names. Neither case may hang, use more CPU than the budget, throw an
 * engine error, or change a built-in prototype.
 *
 * @param options - the parser and its adapters.
 * @returns the two cases.
 * @example
 * ```ts
 * listGrammarCases({ parse: (text) => parseRewrite(text), getIsDocumentedFailure: (o) => o.thrown instanceof InputError })
 * ```
 */
export function listGrammarCases(options: GrammarCasesOptions): Case[] {
  const documented = options.getIsDocumentedFailure ?? getIsDocumentedFailureByDefault
  const cpuBudget = options.cpuMs ?? 1_000
  const guard = options.settleMs ?? 10_000
  const check = async (label: string, text: string): Promise<CaseResult | undefined> => {
    const outcome = await settle(
      measure(() => options.parse(text)),
      guard,
    )
    if (outcome.cpuMs > cpuBudget)
      return {
        ok: false,
        observed: `${label}: the parse used ${outcome.cpuMs.toFixed(0)} ms of CPU, over the ${String(cpuBudget)} ms budget`,
        fix: "Refuse a text over a length limit before parsing it, and bound nesting depth, so the work cannot grow with the attacker's input.",
      }
    if (outcome.threw) {
      if (documented(outcome)) return undefined
      return {
        ok: false,
        observed: `${label}: the parse threw ${describeThrown(outcome.thrown)}, which is not the package's input error`,
        fix: "Wrap the parser so every refusal is the documented input error. A stack overflow (RangeError) on deep nesting means the parser recurses without a depth limit.",
      }
    }
    const shown = fingerprint(outcome.value)
    const extra = ["${", "$(", "`", "*"].find(
      (token) => shown.includes(token) && !text.includes(token),
    )
    if (extra !== undefined)
      return {
        ok: false,
        observed: `${label}: the parsed result holds ${JSON.stringify(extra)}, which the text does not`,
        fix: "Parse only the grammar's own operators and names.",
      }
    if (options.listNames !== undefined) {
      const missing = options.listNames(outcome.value).find((name) => !text.includes(name))
      if (missing !== undefined)
        return {
          ok: false,
          observed: `${label}: the parsed result names ${JSON.stringify(missing)}, which is not in the text`,
          fix: "A parse must name only what the text names. Look for a default or an expansion that adds a name.",
        }
    }
    return undefined
  }
  const sweep =
    (items: readonly (readonly [string, () => string])[]): (() => Promise<CaseResult>) =>
    () =>
      getGuarded(async () => {
        const snapshot = capturePrototypes()
        try {
          for (const [label, make] of items) {
            const failure = await check(label, make())
            if (failure !== undefined) return failure
            const changed = snapshot.listChanges()
            if (changed.length > 0)
              return {
                ok: false,
                observed: `${label}: a built-in prototype changed: ${changed.slice(0, 5).join("; ")}`,
                fix: "Never write to an object you did not create.",
              }
          }
          return { ok: true }
        } finally {
          snapshot.restore()
        }
      })
  return [
    {
      id: "output-injection/grammar-injection",
      category: "output-injection",
      sources: ["CWE-77", "CWE-94", "CWE-1336", "ASVS v5.0.0 1.2.5"],
      run: sweep(
        GRAMMAR_INJECTION_STRINGS.map(
          (text) => [JSON.stringify(text.slice(0, 40)), () => text] as const,
        ),
      ),
    },
    {
      id: "resource-exhaustion/grammar-size",
      category: "resource-exhaustion",
      sources: ["CWE-400", "CWE-674", "CWE-770"],
      run: sweep(
        SIZE_CASES.filter(
          (item) => item.id.startsWith("grammar-") || item.id === "string-200001",
        ).map((item) => [item.id, () => String(buildSized(item.spec))] as const),
      ),
    },
  ]
}
