// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Categories 2 to 6 for a package's functions: `listLibraryCases` runs frozen corpora through each entry and
 * checks what an attacker could observe.
 *
 * Lifted from packages' own boundary, no-throw and hostile-value suites, error-cap's
 * redaction conformance and env-cap's quoted-secret test.
 */
import process from "node:process"
import type { Case, CaseResult, CategoryId } from "../types.js"
import {
  ERROR_CAP_REDACTION_CORPUS,
  HOSTILE_SECRETS,
  SECRET_FORM_IDS,
  SECRET_MARKER,
  findLeakedRun,
  listSecretForms,
} from "../corpora/redaction.js"
import { HOSTILE_VALUES } from "../corpora/hostile-values.js"
import {
  INJECTION_PAYLOADS,
  URL_CASES,
  findNeutralityProblem,
  findParserDisagreement,
  type Sink,
} from "../corpora/injection.js"
import { SIZE_CASES, buildSized } from "../corpora/size.js"
import { UNICODE_TRAPS, formatUnicodeText } from "../corpora/unicode.js"
import {
  getIsDocumentedFailureByDefault,
  describeThrown,
  getGuarded,
  measure,
  formatObservableText,
  settle,
  capturePrototypes,
  type Outcome,
} from "./util.js"

/** The categories `listLibraryCases` can run. */
export type LibraryCategory = Extract<
  CategoryId,
  | "resource-exhaustion"
  | "hostile-values"
  | "unicode-encoding"
  | "output-injection"
  | "secrets-redaction"
>

/** The default for `categories`: all five. */
export const LIBRARY_CATEGORIES: readonly LibraryCategory[] = Object.freeze([
  "resource-exhaustion",
  "hostile-values",
  "unicode-encoding",
  "output-injection",
  "secrets-redaction",
])

/** Redaction under test. */
export interface RedactionAdapter {
  /** The text with its secrets replaced, given the app's own secrets. */
  redact(text: string, values: readonly string[]): string
  /** The families of `ERROR_CAP_REDACTION_CORPUS` to check, such as `["url", "name", "shape"]`. Default: all. */
  readonly rules?: readonly string[]
  /** The secrets to quote. Default `HOSTILE_SECRETS`. */
  readonly secrets?: readonly string[]
  /** The quoted forms to check, by id from `SECRET_FORM_IDS`. Default: every form except `upper-case` and `nfd`. */
  readonly forms?: readonly string[]
}

/** What `listLibraryCases` takes. */
export interface LibraryCasesOptions {
  /** The package's functions, by a unique name. Each takes one input. Wrap a many-argument function. */
  readonly entries: Readonly<Record<string, (input: unknown) => unknown>>
  /**
   * Says whether a thrown outcome is a failure the package documents. Default: a thrown `Error` that is not
   * `TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`, `EvalError` or `URIError`. A package that
   * returns a `[data, error]` pair passes `() => false`, so any throw is a defect. A package whose typed
   * errors share one base class passes `(outcome) => outcome.thrown instanceof MyError`. A returned value is
   * never a defect here.
   */
  readonly getIsDocumentedFailure?: (outcome: Outcome) => boolean
  /**
   * `cpuMs`: the CPU time one call may use. Default 1,000. It is CPU time, not wall-clock time, so it does not
   * fail on a busy machine. `heapBytes`: how much heap a call may keep after a forced collection. Default
   * 67,108,864. It is checked only when the run has `global.gc` (`node --expose-gc`), because heap readings
   * without a collection are a hint, not a measurement.
   */
  readonly budgets?: { readonly cpuMs?: number; readonly heapBytes?: number }
  /** Which categories to run. Default `LIBRARY_CATEGORIES`. */
  readonly categories?: readonly LibraryCategory[]
  /**
   * Functions that neutralise text for one output context, such as an HTML escaper. Each payload for the
   * sink must come out neutral (`findNeutralityProblem`), or be refused with a documented failure.
   */
  readonly sinks?: Readonly<Partial<Record<Sink, (payload: string) => string | Promise<string>>>>
  /** A package's redaction. Runs `ERROR_CAP_REDACTION_CORPUS` and the quoted forms of secrets. */
  readonly redaction?: RedactionAdapter
  /**
   * The package's URL or redirect-target check: `true` when it accepts the text. Runs `URL_CASES` and
   * checks that what it accepts the standard URL parser also reads as plain `http:` or `https:` without credentials.
   */
  readonly checkUrl?: (text: string) => boolean | Promise<boolean>
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 10,000. */
  readonly settleMs?: number
}

interface Item {
  readonly label: string
  make(): unknown
}

/** @returns the forced garbage collector when the run has one. */
function getCollector(): (() => void) | undefined {
  const gc = (globalThis as { gc?: unknown }).gc
  return typeof gc === "function" ? (gc as () => void) : undefined
}

const getKindOf = (outcome: Outcome): string =>
  outcome.threw ? `threw ${describeThrown(outcome.thrown).split(":")[0] ?? ""}` : "returned"

/**
 * Runs frozen corpora through each entry and through the sinks, redaction and URL check, in the
 * categories 2 to 6:
 *
 * - **resource-exhaustion:** `SIZE_CASES` (long strings, 100,000-element and sparse arrays, deep nesting, shared-reference
 *   doubling, entity expansion). Each call must stay under the CPU budget and keep no more than the heap budget after a forced collection.
 * - **hostile-values:** `HOSTILE_VALUES` (throwing and revoked Proxies, throwing getters, `NaN`, `-0`, `BigInt`,
 *   symbols, frozen and sealed objects, cross-realm values). Each is called twice with fresh values, and the
 *   outcome kind must not change between the calls.
 * - **unicode-encoding:** `UNICODE_TRAPS` (lone surrogates, NFC and NFD, confusables, bidi controls, null bytes, overlong
 *   forms, CRLF).
 * - **output-injection:** the `INJECTION_PAYLOADS` as inputs, then each `sinks` entry, then `checkUrl`.
 * - **secrets-redaction:** inputs that carry `SECRET_MARKER`, where no thrown error may show the marker in its
 *   message, stack, `cause` chain, JSON or `util.inspect` text, then `redaction`.
 *
 * Every call also must not throw anything `getIsDocumentedFailure` refuses, must settle, and must leave `Object.prototype`
 * and the other built-in prototypes as they were (restored if not). These cases assert what an attacker can observe. They
 * do not assert the right answer for a payload; the package's own tests do that.
 *
 * @param options - the entries and what to run against them.
 * @returns the cases.
 * @example
 * ```ts
 * const cases = listLibraryCases({
 *   entries: { parse: (input) => parse(input as string) },
 *   budgets: { cpuMs: 500 },
 * })
 * ```
 */
export function listLibraryCases(options: LibraryCasesOptions): Case[] {
  const documented = options.getIsDocumentedFailure ?? getIsDocumentedFailureByDefault
  const cpuBudget = options.budgets?.cpuMs ?? 1_000
  const heapBudget = options.budgets?.heapBytes ?? 67_108_864
  const guard = options.settleMs ?? 10_000
  const categories = options.categories ?? LIBRARY_CATEGORIES
  const cases: Case[] = []

  /** Calls one entry with each item and returns the first problem, or `undefined`. */
  const sweep = async (
    name: string,
    entry: (input: unknown) => unknown,
    items: readonly Item[],
    extra?: {
      readonly retry?: boolean
      readonly secrets?: readonly string[]
      readonly heap?: boolean
    },
  ): Promise<CaseResult> => {
    const snapshot = capturePrototypes()
    const gc = extra?.heap === true ? getCollector() : undefined
    try {
      for (const item of items) {
        const input = item.make()
        gc?.()
        const heapBefore = gc === undefined ? 0 : process.memoryUsage().heapUsed
        let outcome: Outcome & { readonly cpuMs: number }
        try {
          outcome = await settle(
            measure(() => entry(input)),
            guard,
          )
        } catch (error) {
          return {
            ok: false,
            observed: `${name}: ${item.label}: ${describeThrown(error)}`,
            fix: "Make the call finish: look for a loop or a promise that waits on the input.",
          }
        }
        const changed = snapshot.listChanges()
        if (changed.length > 0)
          return {
            ok: false,
            observed: `${name}: ${item.label}: a built-in prototype changed: ${changed.slice(0, 5).join("; ")}`,
            fix: "Never write to an object you did not create. Build the result with Object.create(null) or a Map, and refuse __proto__, constructor and prototype keys.",
          }
        if (outcome.threw && !documented(outcome))
          return {
            ok: false,
            observed: `${name}: ${item.label}: threw ${describeThrown(outcome.thrown)}, which the package does not document`,
            fix: "Check the input's type and size before using it, and throw only the package's documented error. A bare TypeError or RangeError means the input reached code that assumed a safe value.",
          }
        if (outcome.cpuMs > cpuBudget)
          return {
            ok: false,
            observed: `${name}: ${item.label}: used ${outcome.cpuMs.toFixed(0)} ms of CPU, over the ${String(cpuBudget)} ms budget`,
            fix: "Bound the work by the input's size: cap length, depth and element count before processing, and refuse over the cap with the documented error.",
          }
        if (gc !== undefined) {
          gc()
          const kept = process.memoryUsage().heapUsed - heapBefore
          if (kept > heapBudget)
            return {
              ok: false,
              observed: `${name}: ${item.label}: kept ${String(kept)} bytes of heap after a forced collection, over the ${String(heapBudget)} byte budget`,
              fix: "Release what the call allocated: do not cache per-input results without a bound.",
            }
        }
        if (extra?.secrets !== undefined && outcome.threw) {
          const seen = formatObservableText(outcome.thrown)
          const leaked = extra.secrets.find((secret) => seen.includes(secret))
          if (leaked !== undefined)
            return {
              ok: false,
              observed: `${name}: ${item.label}: the thrown error shows the secret marker in its message, stack, cause chain, JSON or inspect text`,
              fix: "Leave input values out of error messages and error properties. Name the field and the rule that failed, not the value.",
            }
        }
        if (extra?.retry === true) {
          let again: Outcome
          try {
            again = await settle(
              measure(() => entry(item.make())),
              guard,
            )
          } catch (error) {
            return {
              ok: false,
              observed: `${name}: ${item.label}: on the second call with a fresh value: ${describeThrown(error)}`,
              fix: "Make the call finish on every call.",
            }
          }
          if (getKindOf(again) !== getKindOf(outcome))
            return {
              ok: false,
              observed: `${name}: ${item.label}: the first call ${getKindOf(outcome)} and the second call ${getKindOf(again)}`,
              fix: "A call with the same kind of input must give the same kind of outcome. Look for state that the first call leaves behind, such as a cache keyed by a hostile value or a mutated default.",
            }
          const changedAgain = snapshot.listChanges()
          if (changedAgain.length > 0)
            return {
              ok: false,
              observed: `${name}: ${item.label}: a built-in prototype changed: ${changedAgain.slice(0, 5).join("; ")}`,
              fix: "Never write to an object you did not create.",
            }
        }
      }
      return { ok: true }
    } finally {
      snapshot.restore()
    }
  }

  const SOURCE_SETS: Readonly<Record<LibraryCategory, readonly string[]>> = {
    "resource-exhaustion": [
      "ASVS v5.0.0 1.3.12",
      "CWE-400",
      "CWE-770",
      "CWE-674",
      "CWE-776",
      "CWE-1333",
    ],
    "hostile-values": [
      "ASVS v5.0.0 15.3.5",
      "CWE-20",
      "none: Proxy, getter, revoked-Proxy and cross-realm hostility is runtime hardening with no first-party id",
    ],
    "unicode-encoding": ["ASVS v5.0.0 1.1.1", "CWE-176", "CWE-158", "CWE-174", "CWE-93", "CWE-113"],
    "output-injection": [
      "ASVS v5.0.0 1.2.1",
      "ASVS v5.0.0 1.2.2",
      "ASVS v5.0.0 1.2.4",
      "ASVS v5.0.0 1.2.5",
      "CWE-79",
      "CWE-89",
      "CWE-78",
      "CWE-88",
      "CWE-22",
      "CWE-117",
      "CWE-1236",
    ],
    "secrets-redaction": ["ASVS v5.0.0 16.5.1", "CWE-209", "CWE-532", "CWE-200"],
  }

  const markerInputs: readonly Item[] = [
    { label: "the marker alone", make: () => SECRET_MARKER },
    { label: "a bearer header", make: () => `Authorization: Bearer ${SECRET_MARKER}` },
    {
      label: "a URL with a password",
      make: () => `postgres://user:${SECRET_MARKER}@db.invalid/app`,
    },
    {
      label: "an object with password and token fields",
      make: () => ({ password: SECRET_MARKER, token: SECRET_MARKER }),
    },
    { label: "an Error holding the marker", make: () => new Error(SECRET_MARKER) },
    { label: "a JSON text with the marker", make: () => JSON.stringify({ apiKey: SECRET_MARKER }) },
  ]

  const itemsFor: Readonly<Record<LibraryCategory, () => readonly Item[]>> = {
    "resource-exhaustion": () =>
      SIZE_CASES.map((c) => ({ label: c.id, make: () => buildSized(c.spec) })),
    "hostile-values": () => HOSTILE_VALUES.map((v) => ({ label: v.id, make: () => v.make() })),
    "unicode-encoding": () =>
      UNICODE_TRAPS.map((t) => ({ label: t.id, make: () => formatUnicodeText(t) })),
    "output-injection": () => INJECTION_PAYLOADS.map((p) => ({ label: p.id, make: () => p.text })),
    "secrets-redaction": () => markerInputs,
  }

  for (const category of categories) {
    for (const [name, entry] of Object.entries(options.entries)) {
      cases.push({
        id: `${category}/entry-${name}`,
        category,
        sources: SOURCE_SETS[category],
        run: () =>
          getGuarded(() =>
            sweep(name, entry, itemsFor[category](), {
              heap: category === "resource-exhaustion",
              retry: category === "hostile-values",
              ...(category === "secrets-redaction" ? { secrets: [SECRET_MARKER] } : {}),
            }),
          ),
      })
    }
  }

  if (categories.includes("output-injection")) {
    for (const [sink, neutralise] of Object.entries(options.sinks ?? {}) as [
      Sink,
      (payload: string) => string | Promise<string>,
    ][]) {
      const sources: Readonly<Record<Sink, readonly string[]>> = {
        html: ["ASVS v5.0.0 1.2.1", "CWE-79"],
        markdown: ["ASVS v5.0.0 1.2.1", "CWE-79", "CWE-74"],
        csv: ["ASVS v5.0.0 1.2.10", "CWE-1236"],
        "sql-value": ["ASVS v5.0.0 1.2.4", "CWE-89"],
        "sql-identifier": ["ASVS v5.0.0 1.2.4", "CWE-89"],
        shell: ["ASVS v5.0.0 1.2.5", "CWE-78"],
        argument: ["ASVS v5.0.0 1.2.5", "CWE-88"],
        path: ["CWE-22"],
        url: ["ASVS v5.0.0 1.2.2", "CWE-79"],
        log: ["ASVS v5.0.0 16.4.1", "CWE-117"],
      }
      cases.push({
        id: `output-injection/sink-${sink}`,
        category: "output-injection",
        sources: sources[sink],
        run: () =>
          getGuarded(async () => {
            const snapshot = capturePrototypes()
            try {
              for (const payload of INJECTION_PAYLOADS.filter((p) => p.sink === sink)) {
                const outcome = await settle(
                  measure(() => neutralise(payload.text)),
                  guard,
                )
                if (outcome.threw) {
                  if (documented(outcome)) continue
                  return {
                    ok: false,
                    observed: `${sink}: ${payload.id}: threw ${describeThrown(outcome.thrown)}, which the package does not document`,
                    fix: "Neutralise or refuse the text with the package's documented error.",
                  }
                }
                if (typeof outcome.value !== "string")
                  return {
                    ok: false,
                    observed: `${sink}: ${payload.id}: returned ${typeof outcome.value}, not a string`,
                    fix: "Make the sink function return the neutralised text as a string, or throw the documented refusal.",
                  }
                const problem = findNeutralityProblem(sink, outcome.value)
                if (problem !== undefined)
                  return {
                    ok: false,
                    observed: `${sink}: ${payload.id}: ${problem}. Output: ${JSON.stringify(outcome.value.slice(0, 120))}`,
                    fix: `Encode for the ${sink} context where the text is written, or refuse the text with the documented error.`,
                  }
              }
              const changed = snapshot.listChanges()
              if (changed.length > 0)
                return {
                  ok: false,
                  observed: `${sink}: a built-in prototype changed: ${changed.slice(0, 5).join("; ")}`,
                  fix: "Never write to an object you did not create.",
                }
              return { ok: true }
            } finally {
              snapshot.restore()
            }
          }),
      })
    }
    const checkUrl = options.checkUrl
    if (checkUrl !== undefined)
      cases.push({
        id: "output-injection/url-check",
        category: "output-injection",
        sources: [
          "ASVS v5.0.0 1.2.2",
          "ASVS v5.0.0 1.3.6",
          "ASVS v5.0.0 3.7.2",
          "CWE-918",
          "CWE-601",
        ],
        run: () =>
          getGuarded(async () => {
            for (const item of URL_CASES) {
              const outcome = await settle(
                measure(() => checkUrl(item.text)),
                guard,
              )
              if (outcome.threw) {
                if (documented(outcome)) continue
                return {
                  ok: false,
                  observed: `${item.id}: threw ${describeThrown(outcome.thrown)}, which the package does not document`,
                  fix: "Return false, or throw the documented refusal, for text that is not an acceptable URL.",
                }
              }
              const accepted = outcome.value === true
              if (item.expect === "refuse" && accepted)
                return {
                  ok: false,
                  observed: `${item.id} (${item.kind}): accepted ${JSON.stringify(item.text)}`,
                  fix: "Parse with new URL(), compare the parsed scheme, hostname and port against an allowlist, and resolve and check the address before fetching. Never test the raw text.",
                }
              if (item.expect === "allow" && !accepted)
                return {
                  ok: false,
                  observed: `${item.id}: refused the ordinary ${JSON.stringify(item.text)}`,
                  fix: "Allow plain public https URLs and same-site paths.",
                }
              if (accepted) {
                const disagreement = findParserDisagreement(item.text)
                if (disagreement !== undefined && item.text.includes("://"))
                  return {
                    ok: false,
                    observed: `${item.id}: accepted ${JSON.stringify(item.text)}, and ${disagreement}`,
                    fix: "Decide from the parsed URL (new URL()), not from the text, so your check and the fetch agree.",
                  }
              }
            }
            return { ok: true }
          }),
      })
  }

  const redaction = options.redaction
  if (categories.includes("secrets-redaction") && redaction !== undefined) {
    const sources = ["ASVS v5.0.0 16.5.1", "CWE-532", "CWE-209", "CWE-200"]
    cases.push({
      id: "secrets-redaction/shapes",
      category: "secrets-redaction",
      sources,
      run: () =>
        getGuarded(async () => {
          const getWanted = (rule: string): boolean =>
            redaction.rules === undefined || redaction.rules.includes(rule)
          for (const item of ERROR_CAP_REDACTION_CORPUS.mustHide.filter((c) => getWanted(c.rule))) {
            const out = redaction.redact(item.text, item.values ?? [])
            const left = (item.hidden ?? []).find((hidden) => out.includes(hidden))
            if (left !== undefined)
              return {
                ok: false,
                observed: `${item.id}: the redacted text still holds a string the corpus marks hidden (${String(left.length)} characters, starting ${JSON.stringify(left.slice(0, 3))})`,
                fix: "Extend the redaction so this shape is hidden, or record the family in the adapter's `rules` as not covered, with the reason.",
              }
          }
          for (const item of ERROR_CAP_REDACTION_CORPUS.mustKeep.filter((c) => getWanted(c.rule))) {
            const text = item.text
            if (redaction.redact(text, item.values ?? []) !== text)
              return {
                ok: false,
                observed: `${item.id}: the redaction changed text that holds no secret`,
                fix: "Narrow the redaction so ordinary text passes unchanged.",
              }
          }
          return { ok: true }
        }),
    })
    cases.push({
      id: "secrets-redaction/quoted-forms",
      category: "secrets-redaction",
      sources,
      run: () =>
        getGuarded(async () => {
          const forms =
            redaction.forms ?? SECRET_FORM_IDS.filter((id) => id !== "upper-case" && id !== "nfd")
          for (const secret of redaction.secrets ?? HOSTILE_SECRETS)
            for (const form of listSecretForms(secret).filter((f) => forms.includes(f.id))) {
              const out = redaction.redact(`request failed with ${form.text} for the caller`, [
                secret,
              ])
              const run = findLeakedRun(out, form.text)
              if (run !== undefined)
                return {
                  ok: false,
                  observed: `the ${form.id} form of a ${String(secret.length)}-character secret left an 8-character run in the output`,
                  fix: `Hide the ${form.id} form of every secret the app gives, as well as the verbatim text.`,
                }
            }
          return { ok: true }
        }),
    })
  }
  return cases
}
