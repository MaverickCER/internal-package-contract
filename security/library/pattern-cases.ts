// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 2, ReDoS: `listPatternCases` probes each exported pattern with inputs built from the pattern
 * itself and checks how its CPU time grows, not one fixed time on one machine.
 */
import type { Case, CaseResult } from "../types.js"
import { getCpuNow, getGuarded } from "./util.js"

const SOURCES = ["ASVS v5.0.0 1.3.12", "CWE-1333", "CWE-400"] as const

/** A pattern, or a function that tests text (a length guard followed by a pattern, for example). */
export type PatternSubject = RegExp | ((text: string) => unknown)

/** What `listPatternCases` takes. */
export interface PatternCasesOptions {
  /** Each exported pattern or matcher, by a unique name. */
  readonly patterns: Readonly<Record<string, PatternSubject>>
  /**
   * The CPU time, in milliseconds, one probe may use. Default 250. CPU time does not grow when the
   * machine is busy, so this does not fail on load.
   */
  readonly cpuMs?: number
  /**
   * The largest allowed ratio of the time for a probe of size `2n` to the time for size `n`, once a
   * probe takes 5 ms or more. A linear pattern doubles (2) and a quadratic pattern quadruples (4).
   * Default 3.
   */
  readonly maxRatio?: number
  /** The largest probe size, in characters. Default 65,536. */
  readonly maxSize?: number
  /** Extra characters to build probes from, in addition to those read from each pattern. */
  readonly alphabet?: readonly string[]
}

/** Class escapes and the character each is probed with. */
const CLASS_REPRESENTATIVES: Readonly<Record<string, string>> = {
  d: "1",
  D: "a",
  w: "a",
  W: " ",
  s: " ",
  S: "a",
  n: "\n",
  r: "\r",
  t: "\t",
}

/**
 * @param source - a regular expression's source text.
 * @returns the characters worth building probes from: its literal characters, one character for each
 *   class escape, the ends of each range, and `a` for `.`. At most 8.
 * @example
 * ```ts
 * listAlphabet("^(\\d+)+$") // ["1"]
 * ```
 */
export function listAlphabet(source: string): string[] {
  const found = new Set<string>()
  let inClass = false
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] as string
    if (ch === "\\") {
      const next = source[i + 1]
      i += 1
      if (next === undefined) break
      if (Object.hasOwn(CLASS_REPRESENTATIVES, next))
        found.add(CLASS_REPRESENTATIVES[next] as string)
      else if (!/[bBkpPu0-9cx]/u.test(next)) found.add(next)
      continue
    }
    if (inClass) {
      if (ch === "]") inClass = false
      else if (ch !== "^" && ch !== "-") found.add(ch)
      continue
    }
    if (ch === "[") {
      inClass = true
      if (source[i + 1] === "^") found.add("a")
    } else if (ch === ".") found.add("a")
    else if (!/[\^$|?*+(){}]/u.test(ch)) found.add(ch)
  }
  if (found.size === 0) found.add("a")
  return [...found].slice(0, 8)
}

/** @returns a character that is not in the alphabet, to end a probe so the match fails late. */
function getFailingSuffix(alphabet: readonly string[]): string {
  return ["!", "~", "\u2603", "\u0001"].find((ch) => !alphabet.includes(ch)) ?? "\u2603"
}

/** The most wall-clock time, in milliseconds, one probe step may take before the case stops climbing. */
const WALL_STOP_MS = 3_000

/**
 * The CPU time of one test, the best of three, and the wall-clock time the three runs took. A run that
 * the CPU clock reads as 0 ms while 20 ms or more passed on the wall clock is read by the wall clock, so
 * a broken CPU clock cannot hide exponential growth. Once a run passes `WALL_STOP_MS` of wall time the
 * remaining runs are skipped: no regular expression can be interrupted, so the next step must not run.
 */
function getBest(
  test: (text: string) => unknown,
  text: string,
): { readonly cpu: number; readonly wall: number } {
  let least = Number.POSITIVE_INFINITY
  const started = performance.now()
  for (let i = 0; i < 3; i += 1) {
    const wallStart = performance.now()
    const start = getCpuNow()
    test(text)
    const wallUsed = performance.now() - wallStart
    const cpuUsed = getCpuNow() - start
    least = Math.min(least, cpuUsed <= 0 && wallUsed >= 20 ? wallUsed : cpuUsed)
    if (wallUsed > WALL_STOP_MS) break
  }
  return { cpu: least, wall: performance.now() - started }
}

function getSubjectFunction(subject: PatternSubject): (text: string) => unknown {
  if (typeof subject === "function") return subject
  const copy = new RegExp(subject.source, subject.flags.replace(/[gy]/gu, ""))
  return (text) => copy.test(text)
}

/**
 * One case for each pattern. For each character the pattern uses, it builds probes `c × n + suffix` and
 * `suffix + c × n`, and checks in two steps:
 *
 * 1. **Exponential growth.** With `n` from 8 in steps of 2 to 64, once a probe takes 20 ms, the time must
 *    not grow 2.5 times or more over the previous step.
 * 2. **Polynomial growth.** With `n` from 1,000 doubling to `maxSize`, no probe may use more than `cpuMs`,
 *    and from 5 ms up the time for `2n` over the time for `n` must stay under `maxRatio`.
 *
 * Probes come from each pattern, so a pattern that needs digits to go wrong is probed with digits. The
 * time is CPU time, the best of three runs. A pattern whose first step is exponential can still take
 * seconds before the check ends, since no regular expression can be interrupted.
 *
 * @param options - the patterns and the budgets.
 * @returns one case for each pattern, in the category `resource-exhaustion`.
 * @example
 * ```ts
 * listPatternCases({ patterns: { slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/u } })
 * ```
 */
export function listPatternCases(options: PatternCasesOptions): Case[] {
  const budget = options.cpuMs ?? 250
  const maxRatio = options.maxRatio ?? 3
  const maxSize = options.maxSize ?? 65_536
  return Object.entries(options.patterns).map(([name, subject]) => ({
    id: `resource-exhaustion/pattern-${name}`,
    category: "resource-exhaustion" as const,
    sources: SOURCES,
    run: (): Promise<CaseResult> =>
      getGuarded(async () => {
        const test = getSubjectFunction(subject)
        const alphabet =
          typeof subject === "function"
            ? ["a", " ", "1", "-", ...(options.alphabet ?? [])]
            : [...listAlphabet(subject.source), ...(options.alphabet ?? [])]
        const suffix = getFailingSuffix(alphabet)
        const probes: readonly (readonly [string, (n: number) => string])[] = alphabet.flatMap(
          (ch) => [
            [
              `"${JSON.stringify(ch).slice(1, -1)}" repeated, then a failing character`,
              (n: number) => ch.repeat(n) + suffix,
            ] as const,
            [
              `a failing character, then "${JSON.stringify(ch).slice(1, -1)}" repeated`,
              (n: number) => suffix + ch.repeat(n),
            ] as const,
          ],
        )
        for (const [label, build] of probes) {
          let previous = 0
          for (let n = 8; n <= 64; n += 2) {
            const step = getBest(test, build(n))
            const time = step.cpu
            if (step.wall > WALL_STOP_MS * 3 && !(time >= 20))
              return {
                ok: false,
                observed: `${name}: on ${label}, ${String(step.wall.toFixed(0))} ms of wall-clock time at ${String(n)} characters while the CPU clock read ${String(time.toFixed(0))} ms. The probe was stopped there.`,
                fix: "Rewrite the pattern so no group repeats something that can match the same text in two ways (no nested quantifier such as (a+)+, no overlapping alternatives), or check the input's length before the pattern runs.",
              }
            if (time >= 20 && previous > 0 && time / previous >= 2.5)
              return {
                ok: false,
                observed: `${name}: on ${label}, ${String(time.toFixed(0))} ms of CPU at ${String(n)} characters, ${String((time / previous).toFixed(1))} times the time at ${String(n - 2)}. Growth that fast is exponential.`,
                fix: "Rewrite the pattern so no group repeats something that can match the same text in two ways (no nested quantifier such as (a+)+, no overlapping alternatives), or check the input's length before the pattern runs.",
              }
            if (time >= 20 && time > budget) break
            previous = time
          }
          let before = 0
          for (let n = 1_000; n <= maxSize; n *= 2) {
            const step = getBest(test, build(n))
            const time = step.cpu
            if (step.wall > WALL_STOP_MS * 3 && !(time > budget))
              return {
                ok: false,
                observed: `${name}: on ${label}, ${String(step.wall.toFixed(0))} ms of wall-clock time at ${String(n)} characters while the CPU clock read ${String(time.toFixed(0))} ms. The probe was stopped there.`,
                fix: "Cap the input's length before the pattern runs, and rewrite the pattern so it cannot rescan the same text from many start positions.",
              }
            if (time > budget)
              return {
                ok: false,
                observed: `${name}: on ${label}, ${String(time.toFixed(0))} ms of CPU at ${String(n)} characters, over the ${String(budget)} ms budget.`,
                fix: "Cap the input's length before the pattern runs, and rewrite the pattern so it cannot rescan the same text from many start positions (anchor it, or replace trailing-space checks with a scan from the end).",
              }
            if (before >= 5 && time / before > maxRatio)
              return {
                ok: false,
                observed: `${name}: on ${label}, the time went from ${String(before.toFixed(1))} ms to ${String(time.toFixed(1))} ms when the input doubled from ${String(n / 2)} to ${String(n)} characters, ${String((time / before).toFixed(1))} times. Linear growth is 2 times.`,
                fix: "The cost grows faster than the input. Cap the input's length before the pattern runs, or rewrite the pattern to match in one pass.",
              }
            before = time
          }
        }
        return { ok: true }
      }),
  }))
}
