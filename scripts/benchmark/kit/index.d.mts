// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/* eslint-disable @typescript-eslint/no-explicit-any -- suites and results are plain, user-shaped
   data that `defineSuite` and `validateResults` validate. Typing every nested figure would force
   casts on every consumer and test. */
// Hand-authored declarations for the benchmark kit (see classify-complexity.d.mts for why a sibling
// `.d.mts` is used instead of `allowJs`). Suites are plain `.mjs`, so the shapes are intentionally
// permissive; `defineSuite` is the real validator.

/**
 * A growth class a benchmark can expect or a measurement can show.
 *
 * @remarks
 * The classes run from the cheapest to the dearest: `constant`, `logarithmic`, `linear`, `linearithmic`,
 * `quadratic`, `cubic-or-worse`. {@link judgeAgreement} compares two classes by their distance in that order. A
 * class is an estimate from a bounded ladder of sizes, so neighbouring classes can look alike.
 *
 * @example
 * ```ts
 * import type { ComplexityClass } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const expected: ComplexityClass = "linear"
 * console.log(expected) // "linear"
 * ```
 *
 * @see {@link COMPLEXITY_NOTATION}
 * @see {@link judgeAgreement}
 */
export type ComplexityClass =
  "constant" | "logarithmic" | "linear" | "linearithmic" | "quadratic" | "cubic-or-worse"

/**
 * The notation that names each {@link ComplexityClass}, for example `O(n)` for `linear`.
 *
 * @remarks
 * The object is frozen. Its key order is the order of the classes from cheapest to dearest, and
 * {@link judgeAgreement} relies on it. The object is a lookup only: it reads nothing and writes nothing.
 *
 * @example
 * ```ts
 * import { COMPLEXITY_NOTATION } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(COMPLEXITY_NOTATION.linear) // "O(n)"
 * console.log(COMPLEXITY_NOTATION["cubic-or-worse"]) // "O(n³) or worse"
 * ```
 *
 * @see {@link ComplexityClass}
 */
export const COMPLEXITY_NOTATION: Readonly<Record<ComplexityClass, string>>
/**
 * Builds the name of one measured group: `fn:<id>`, then `@<variant>` for a variant, then `#<variable>` for
 * a swept variable other than the suite's unit.
 *
 * @remarks
 * The function joins strings and checks nothing. An id, variant or variable that contains `@` or `#` gives
 * a name that {@link parseGroup} reads back differently.
 *
 * @param id - The function's id.
 * @param variant - The variant's name.
 * @param variable - A swept variable other than the suite's unit.
 * @returns The group name.
 * @example
 * ```ts
 * import { formatGroupName } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatGroupName("parse")) // "fn:parse"
 * console.log(formatGroupName("parse", "cached", "depth")) // "fn:parse@cached#depth"
 * ```
 *
 * @see {@link parseGroup}
 */
export function formatGroupName(id: string, variant?: string, variable?: string): string
/**
 * Splits a group name written by {@link formatGroupName} into its parts.
 *
 * @remarks
 * Only a name that starts with `fn:` is a function's group. The end-to-end groups (`end-to-end:baseline`
 * and the like) are not, and give `undefined`. Pure; never throws.
 *
 * @param group - A group name.
 * @returns The id, with the variant and variable when the name has them, or `undefined` for a group that is
 *   not a function's.
 * @example
 * ```ts
 * import { parseGroup } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(parseGroup("fn:parse@cached#depth")) // { id: "parse", variant: "cached", variable: "depth" }
 * console.log(parseGroup("end-to-end:baseline")) // undefined
 * ```
 *
 * @see {@link formatGroupName}
 */
export function parseGroup(
  group: string,
): { id: string; variant?: string; variable?: string } | undefined
/**
 * The most words a sentence may have in the text a suite supplies, since BENCHMARKS.md prints that text as written.
 *
 * @see {@link getLongSentence}
 */
export const MAX_SENTENCE_WORDS: 25
/**
 * Finds the first sentence in a text that has more than {@link MAX_SENTENCE_WORDS} words.
 *
 * @remarks
 * The rule {@link defineSuite} applies to every explanation a suite gives. A sentence ends at `.`, `!` or `?`
 * followed by white space, and a code span in backticks counts as one word. Use it to test your own suite text,
 * or other text BENCHMARKS.md prints, against the same rule. Pure; never throws.
 *
 * @param value - The text to read.
 * @returns The first sentence over the limit, with code spans shown as `code`, or `undefined` when none is.
 * @example
 * ```ts
 * import { getLongSentence } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(getLongSentence("Short and clear.")) // undefined
 * ```
 *
 * @see {@link MAX_SENTENCE_WORDS}
 */
export function getLongSentence(value: string): string | undefined
/**
 * Picks the growth class and reason that apply to one measured group.
 *
 * @remarks
 * The first that exists wins: the swept variable's entry in `fn.sweeps` (when `variable` names one), then
 * the variant's own `expectedComplexity`, then the function's. A variant that has its own class has its own
 * reason too.
 *
 * @param fn - A function entry of a suite.
 * @param variant - One of its variants, when the group measures one.
 * @param variable - The swept variable the group varies, when it is not the suite's unit.
 * @returns The expected class and the reason for it.
 * @throws TypeError when `fn` is `undefined` or `null`. Pass the suite's function entry.
 * @example
 * ```ts
 * import { getExpectation } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const fn = { expectedComplexity: "linear", complexityReason: "It visits each record once." }
 * console.log(getExpectation(fn).expectedComplexity) // "linear"
 * ```
 *
 * @see {@link defineSuite}
 */
export function getExpectation(
  fn: any,
  variant?: any,
  variable?: string,
): { expectedComplexity: ComplexityClass; complexityReason: string }
/**
 * Thrown by {@link defineSuite} with every documentation or shape problem found.
 *
 * @remarks
 * The message lists each problem on its own line after `The benchmark suite is not valid:`. `problems`
 * holds the same list as an array. `name` is `"SuiteDefinitionError"`.
 *
 * @example
 * ```ts
 * import { SuiteDefinitionError, defineSuite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * try {
 *   // A suite read from JSON is not checked by the compiler, so defineSuite checks it.
 *   defineSuite(JSON.parse("{}"))
 * } catch (error) {
 *   if (error instanceof SuiteDefinitionError) console.log(error.problems.length > 0) // true
 * }
 * ```
 *
 * @see {@link defineSuite}
 */
export class SuiteDefinitionError extends Error {
  constructor(problems: readonly string[])
  readonly problems: readonly string[]
}

/**
 * One variable that can change a benchmark's cost, and how the benchmark treats it.
 *
 * @remarks
 * `how` is `"swept"` for the tier axis, `"variant"` for a measured variant, and `"fixed"` for a value held
 * on purpose. A `"fixed"` variable needs a `value` that says what it was held at. {@link defineSuite}
 * refuses a missing `name`, a `description` under 10 characters and any other `how`.
 *
 * @example
 * ```ts
 * import type { SuiteVariable } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const variable: SuiteVariable = { name: "record", description: "The number of records.", how: "swept" }
 * ```
 *
 * @see {@link SuiteBenchmark}
 */
export interface SuiteVariable {
  name: string
  description: string
  how: "swept" | "variant" | "fixed"
  value?: unknown
}
/**
 * One benchmarked function of a {@link Suite}, with the documentation that makes its figures readable.
 *
 * @remarks
 * A benchmark is runnable in one of two forms: `call` with `createInput` (the function and the arguments to give
 * it at size `n`), or `run` with an optional `setup`. Giving both forms is a definition error. `why`,
 * `poorPerformanceMeans` and `complexityReason` must each be a real explanation of at least 20 characters.
 * `id` is kebab-case. `tiers`, when set, needs at least four sizes and a `tiersReason`.
 *
 * @example
 * ```ts
 * import type { SuiteBenchmark } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const benchmark: SuiteBenchmark = {
 *   id: "parse-records",
 *   name: "parseRecords",
 *   why: "Every call of the package parses records, so this is the package's own cost.",
 *   poorPerformanceMeans: "A slow parse delays every request that reads records.",
 *   expectedComplexity: "linear",
 *   complexityReason: "It visits each record once and does constant work for each.",
 *   variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *   setup: (n) => Array.from({ length: n }, (_, index) => index),
 *   run: (records: number[]) => records.length,
 * }
 * ```
 *
 * @see {@link Suite}
 * @see {@link defineSuite}
 */
export interface SuiteBenchmark {
  id: string
  name: string
  why: string
  poorPerformanceMeans: string
  expectedComplexity: ComplexityClass
  complexityReason: string
  variables: SuiteVariable[]
  /**
   * What the function does with each parameter (or key) of the public functions it exercises:
   * `swept`, `sweep:<variable>`, `variant:<name>`, `fixed: <why>` or `not covered: <why>`.
   */
  covers?: Record<string, Record<string, string>>
  /** Other variables the function sweeps, each measured on its own with the rest held at their base values. */
  sweeps?: {
    variable: string
    description: string
    baseValue: number
    primaryValue?: number
    tiers?: readonly number[]
    expectedComplexity: ComplexityClass
    complexityReason: string
  }[]
  variants?: {
    name: string
    description: string
    options?: unknown
    expectedComplexity?: ComplexityClass
    complexityReason?: string
  }[]
  notCovered?: { name: string; reason: string }[]
  inEndToEnd?:
    | {
        callsPerOperation: number | ((n: number) => number)
        includes?: string[] | undefined
        description: string
        variant?: string
      }
    | undefined
  tiers?: readonly number[]
  tiersReason?: string
  fresh?: boolean
  sampling?: {
    warmupIterations?: number
    targetDurationMs?: number
    minIterations?: number
    maxIterations?: number
    minSampleMs?: number
  }
  setup?: (
    n: number,
    options?: unknown,
    context?: { variable: string; values: Record<string, number> },
  ) => unknown
  run?: (ctx: any) => unknown
  call?: (...args: any[]) => unknown
  createInput?: (
    n: number,
    options?: unknown,
    context?: { variable: string; values: Record<string, number> },
  ) => unknown[]
  teardown?: (ctx: any) => unknown
}
/**
 * One side of the end-to-end comparison: the work done without the package, or the same work through it.
 *
 * @remarks
 * Like {@link SuiteBenchmark}, a side is runnable as `call` with `createInput`, or as `run` with an optional
 * `setup`. `fresh` builds new state before every sample instead of once per size.
 *
 * @example
 * ```ts
 * import type { SuiteSide } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const side: SuiteSide = {
 *   description: "Loops over the records without the package.",
 *   setup: (n) => Array.from({ length: n }, (_, index) => index),
 *   run: (records: number[]) => records.length,
 * }
 * ```
 *
 * @see {@link Suite}
 */
export interface SuiteSide {
  description: string
  fresh?: boolean
  sampling?: SuiteBenchmark["sampling"]
  setup?: (n: number) => unknown
  run?: (ctx: any) => unknown
  call?: (...args: any[]) => unknown
  createInput?: (n: number, options?: unknown) => unknown[]
  teardown?: (ctx: any) => unknown
}
/**
 * A benchmark suite: what is measured, why, and what each result should look like.
 *
 * @remarks
 * {@link defineSuite} checks a suite and returns it with defaults applied. A suite is plain data plus the
 * functions to run, so it is trusted code: running it executes every `setup`, `run` and `teardown` in the
 * benchmark process.
 *
 * @example
 * ```ts
 * import type { Suite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const suite: Suite = {
 *   package: { name: "my-package" },
 *   workload: { unit: "record", description: "One record in the input list." },
 *   endToEnd: {
 *     purpose: "Shows what routing records through the package adds to a plain loop over them.",
 *     baseline: { description: "Loops over the records without the package.", run: () => 0 },
 *     withPackage: { description: "Handles the same records through the package.", run: () => 0 },
 *   },
 *   functions: [],
 * }
 * ```
 *
 * @see {@link defineSuite}
 * @see {@link SuiteBenchmark}
 * @see {@link SuiteSide}
 */
export interface Suite {
  package: { name: string; version?: string; bundleFiles?: string[] }
  workload: { unit: string; description: string; typicalN?: number }
  tiers?: readonly number[]
  endToEnd: {
    purpose: string
    baseline: SuiteSide
    withPackage: SuiteSide
    variables?: SuiteVariable[]
  }
  functions: SuiteBenchmark[]
  /** Public functions with several inputs that have no benchmark, each with the reason. */
  notBenchmarked?: Record<string, string>
}
/**
 * Checks a benchmark suite and returns it with defaults applied.
 *
 * @remarks
 * A benchmark nobody can interpret is noise, so the documentation is part of the definition: why each
 * function is measured, what poor performance would mean, the expected growth class with its reason, every
 * variable that can change the cost, and what each benchmark covers of the public functions. Every gap is
 * collected and thrown together, not one at a time.
 *
 * Defaults: `tiers` is {@link STANDARD_TIERS}, and `workload.typicalN` is 640, which must be one of the
 * tiers. The `call` and `createInput` shorthand is turned into `setup` and `run`. The returned object is frozen
 * at its top level and its `workload` is frozen; the nested entries are not. Nothing is run or read from
 * disk.
 *
 * @param suite - The suite definition.
 * @returns The same suite with `tiers` and `workload.typicalN` filled in.
 * @throws {@link SuiteDefinitionError} when anything is missing, malformed or undocumented. Its `problems`
 *   list names each one by path. Fix them and call again.
 * @example
 * ```ts
 * import { defineSuite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * export default defineSuite({
 *   package: { name: "my-package", version: "1.0.0" },
 *   workload: { unit: "record", description: "One record in the input list." },
 *   endToEnd: {
 *     purpose: "Shows what routing records through the package adds to a plain loop over them.",
 *     baseline: {
 *       description: "Loops over the records without the package.",
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *     withPackage: {
 *       description: "Handles the same records through the package.",
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *     variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *   },
 *   functions: [
 *     {
 *       id: "parse-records",
 *       name: "parseRecords",
 *       why: "Every call of the package parses records, so this is the package's own cost.",
 *       poorPerformanceMeans: "A slow parse delays every request that reads records.",
 *       expectedComplexity: "linear",
 *       complexityReason: "It visits each record once and does constant work for each.",
 *       variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *   ],
 * })
 * ```
 *
 * @see {@link Suite}
 * @see {@link runSuite}
 * @see `benchmarks/WRITING-BENCHMARKS.md`
 */
export function defineSuite(suite: Suite): Suite & { tiers: readonly number[] }

/**
 * The one standard ladder of sizes every benchmark is measured on: 20, 40, 80, 160, 320, 640, 1280, 2560,
 * 5120, 10240.
 *
 * @remarks
 * The sizes double, so a log-log fit has enough spread to tell the growth classes apart. The array is
 * frozen. `n` is whatever a suite declares as its workload unit.
 *
 * @example
 * ```ts
 * import { STANDARD_TIERS } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(STANDARD_TIERS.length) // 10
 * ```
 *
 * @see {@link QUICK_TIERS}
 * @see {@link validateTiers}
 */
export const STANDARD_TIERS: readonly number[]
/**
 * A shorter ladder for quick local runs and CI smoke checks: the first five of {@link STANDARD_TIERS}.
 *
 * @remarks
 * The sizes are 20, 40, 80, 160 and 320. {@link runSuite} uses them when `quick` is set. Results measured
 * on them are for a smoke test, not for committed figures. The array is frozen.
 *
 * @example
 * ```ts
 * import { QUICK_TIERS } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(QUICK_TIERS) // [20, 40, 80, 160, 320]
 * ```
 *
 * @see {@link STANDARD_TIERS}
 */
export const QUICK_TIERS: readonly number[]
/**
 * Names a tier from its size, for example `n640`.
 *
 * @remarks
 * The name is `n` plus the size, so a tier is self-describing in a table or history file.
 * {@link validateResults} expects tier names of the form `n<digits>`.
 *
 * @param size - A tier size.
 * @returns The tier's name.
 * @example
 * ```ts
 * import { formatTierName } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatTierName(640)) // "n640"
 * ```
 *
 * @see {@link STANDARD_TIERS}
 */
export function formatTierName(size: number): string
/**
 * Checks a list of tier sizes.
 *
 * @remarks
 * A valid list has at least four sizes, all positive integers, in strictly ascending order; fewer points
 * cannot support a growth-rate estimate. A list that is not an array, or has fewer than four sizes, gives
 * one problem and stops. The `minimum` parameter is declared here but the implementation takes only `tiers`
 * and always requires four. Pure; never throws.
 *
 * @param tiers - Candidate sizes.
 * @param minimum - Declared by this signature; the implementation does not read it.
 * @returns The problems found; empty when the list is valid.
 * @example
 * ```ts
 * import { validateTiers } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(validateTiers([20, 40, 80, 160])) // []
 * console.log(validateTiers([20, 40])) // ["tiers must list at least 4 sizes, or the growth rate (big-O) cannot be estimated"]
 * ```
 *
 * @see {@link STANDARD_TIERS}
 */
export function validateTiers(tiers: readonly number[], minimum?: number): string[]

/**
 * The summary of a list of per-iteration durations, in milliseconds.
 *
 * @remarks
 * `stdDevMs` is the population standard deviation (the sum of squares is divided by the count). `p95Ms` and
 * `medianMs` are nearest-rank percentiles. An empty list gives zeros. `warmupIterations` is carried through
 * from the caller; it is not counted in `iterations`.
 *
 * @example
 * ```ts
 * import { computeDurationStats, type DurationStats } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const stats: DurationStats = computeDurationStats([1, 2, 3], 2)
 * console.log(stats.medianMs, stats.iterations) // 2 3
 * ```
 *
 * @see {@link computeDurationStats}
 */
export interface DurationStats {
  minMs: number
  medianMs: number
  p95Ms: number
  maxMs: number
  stdDevMs: number
  iterations: number
  warmupIterations: number
}
/**
 * Summarizes raw per-iteration durations.
 *
 * @remarks
 * The input is not changed; the function sorts a copy. Pure; never throws. See {@link DurationStats} for
 * how each figure is computed.
 *
 * @param values - Raw per-iteration values, in milliseconds.
 * @param warmupIterations - How many discarded warmup runs preceded them.
 * @returns The minimum, median, 95th percentile, maximum, standard deviation and counts.
 * @example
 * ```ts
 * import { computeDurationStats } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const stats = computeDurationStats([4, 1, 3, 2], 1)
 * console.log(stats.minMs, stats.maxMs, stats.medianMs) // 1 4 3
 * ```
 *
 * @see {@link computePercentile}
 * @see {@link sample}
 */
export function computeDurationStats(
  values: readonly number[],
  warmupIterations: number,
): DurationStats
/**
 * The nearest-rank percentile of a sorted list.
 *
 * @remarks
 * The index is `floor(p × length)`, kept inside the list. The list must already be in ascending order; the
 * function does not sort or check. An empty list gives 0.
 *
 * @param sorted - Ascending values.
 * @param p - The percentile as a fraction from 0 to 1.
 * @returns The value at that rank, or 0 for an empty list.
 * @example
 * ```ts
 * import { computePercentile } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(computePercentile([1, 2, 3, 4], 0.5)) // 3
 * console.log(computePercentile([], 0.95)) // 0
 * ```
 *
 * @see {@link computeDurationStats}
 */
export function computePercentile(sorted: readonly number[], p: number): number
/**
 * Lets an operation report its own duration, for work timed elsewhere (a child process whose
 * start-to-finish time the parent measures).
 *
 * @remarks
 * Return `measureTimed(ms)` from the operation. {@link sample} and {@link samplePaired} record that figure as the
 * wall time. Any other return value, numbers included, is a result and is never read as a time. A sample
 * that batches several repetitions (see {@link sample}) ignores the marker, since a reported time cannot be
 * divided between repetitions. The marker is keyed by
 * `Symbol.for("internal-package-contract.benchmark.timed")`.
 *
 * @param ms - The duration to record, in milliseconds.
 * @returns A marker the samplers recognize.
 * @example
 * ```ts
 * import { sample, measureTimed } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const result = await sample(() => measureTimed(12.5), { warmupIterations: 0, minIterations: 1, maxIterations: 1 })
 * console.log(result.wallMs) // [12.5]
 * ```
 *
 * @see {@link sample}
 */
export function measureTimed(ms: number): object
/**
 * Reads this process's memory use.
 *
 * @remarks
 * The figures come from `process.memoryUsage()`, in bytes: resident set size and heap in use. The call
 * reads only the current process.
 *
 * @returns The resident set size and the heap in use.
 * @example
 * ```ts
 * import { captureMemory } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const { rssBytes, heapUsedBytes } = captureMemory()
 * console.log(rssBytes > 0 && heapUsedBytes > 0) // true
 * ```
 *
 * @see {@link sample}
 */
export function captureMemory(): { rssBytes: number; heapUsedBytes: number }
/**
 * The statistics of a list of paired differences, in milliseconds.
 *
 * @remarks
 * `stdDevMs` is the sample standard deviation (divided by pairs minus one). `ci95Ms` is the half-width of
 * the 95% confidence interval of the mean difference, from Student's t for up to 31 pairs and 1.96 beyond;
 * it is `null` below two pairs, where no interval exists.
 *
 * @example
 * ```ts
 * import { computePairedStats, type PairedStats } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const stats: PairedStats = computePairedStats([1, 2, 3])
 * console.log(stats.pairs, stats.meanMs) // 3 2
 * ```
 *
 * @see {@link computePairedStats}
 */
export interface PairedStats {
  pairs: number
  medianMs: number
  meanMs: number
  stdDevMs: number
  ci95Ms: number | null
}
/**
 * Summarizes the per-pair differences of two interleaved sides.
 *
 * @remarks
 * Each difference is the second side's time minus the first's. The input is not changed. An empty list
 * gives zeros and a `null` interval. Pure; never throws.
 *
 * @param differences - One per pair: the second side's time minus the first's.
 * @returns The median and mean difference, its sample standard deviation, and the half-width of its 95%
 *   confidence interval.
 * @example
 * ```ts
 * import { computePairedStats } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const stats = computePairedStats([0.5, 0.7, 0.6])
 * console.log(stats.pairs, stats.ci95Ms !== null) // 3 true
 * ```
 *
 * @see {@link samplePaired}
 */
export function computePairedStats(differences: readonly number[]): PairedStats
/**
 * One side of a paired sample: the operation and the untimed steps around it.
 *
 * @remarks
 * `prepare` and `release` run untimed around every sample of this side. `instruments` replaces the clock
 * and gauges for this side only; it exists so a test can control time.
 *
 * @example
 * ```ts
 * import type { PairedSide } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const side: PairedSide = { run: () => [3, 1, 2].sort() }
 * ```
 *
 * @see {@link samplePaired}
 */
export interface PairedSide {
  run: () => unknown
  prepare?: () => unknown
  release?: () => unknown
  instruments?: {
    getNow: () => number
    getCpuUsage: (previous?: { user: number; system: number }) => { user: number; system: number }
    getHeapUsed: () => number
    collectGarbage: (() => void) | undefined
  }
}
/**
 * Samples two operations interleaved, A B then B A then A B, so a drift in the machine lands on both sides
 * alike.
 *
 * @remarks
 * A drift over the run (a boost clock, a thermal limit, a neighbour on the runner) affects both sides
 * equally, so the per-pair difference carries only what distinguishes them. Judge that difference when two
 * sides are close; two separately sampled medians add their noise together, a pair subtracts it. No
 * batching: use it for operations long enough to time on their own.
 *
 * Counts are in pairs. Defaults: `warmupIterations` 1, `targetDurationMs` 300, `minIterations` 5,
 * `maxIterations` 60. Once `minIterations` pairs are taken, sampling stops when `targetDurationMs` of wall
 * time has passed or `maxIterations` is reached. `gc()` runs before each sample when Node was started with
 * `--expose-gc`. The last result of each operation is kept in `globalThis.__benchmarkSink` so the work
 * cannot be removed as dead code.
 *
 * Security: the sides are caller code and run in this process with full privileges.
 *
 * @param sides - The two operations, `a` and `b`.
 * @param options - Counts and instruments.
 * @returns Per-pair wall time, CPU time and heap change for each side, the per-pair difference (b minus a)
 *   and how the sampling was configured.
 * @throws Whatever a side's `run`, `prepare` or `release` throws. When a side's `run` throws, its `release` still
 *   runs, then the promise rejects with the operation's error, or an `AggregateError` holding both when
 *   `release` throws too. Fix the operation and run again.
 * @example
 * ```ts
 * import { computePairedStats, samplePaired } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const result = await samplePaired(
 *   { a: { run: () => [3, 1, 2].sort() }, b: { run: () => [3, 2, 1].sort() } },
 *   { warmupIterations: 0, minIterations: 3, maxIterations: 3 },
 * )
 * console.log(computePairedStats(result.differenceMs).pairs) // 3
 * ```
 *
 * @see {@link sample}
 * @see {@link computePairedStats}
 * @see {@link PairedSide}
 */
export function samplePaired(
  sides: { a: PairedSide; b: PairedSide },
  options?: {
    warmupIterations?: number
    targetDurationMs?: number
    minIterations?: number
    maxIterations?: number
    instruments?: PairedSide["instruments"]
  },
): Promise<{
  a: { wallMs: number[]; cpuMs: number[]; heapDeltaBytes: number[] }
  b: { wallMs: number[]; cpuMs: number[]; heapDeltaBytes: number[] }
  differenceMs: number[]
  configuration: Record<string, unknown>
}>
/**
 * Samples one operation repeatedly and returns per-operation wall time, CPU time and heap change.
 *
 * @remarks
 * The operation runs `warmupIterations` discarded times, then in counted samples until `targetDurationMs`
 * of wall time has passed or `maxIterations` is reached, never fewer than `minIterations`. Defaults:
 * `warmupIterations` 2, `targetDurationMs` 300, `minIterations` 5, `maxIterations` 60, `minSampleMs` 1.
 * `gc()` runs before each counted sample when Node was started with `--expose-gc`, so one sample's garbage
 * is not billed to the next.
 *
 * An operation faster than `minSampleMs` is below what the clock can resolve. It repeats back to back
 * inside one sample, in a batch sized from the last warmup run (at most 100000), and each figure is divided
 * by the batch size. Batching is off when `prepare` is given (fresh state per sample cannot be repeated),
 * when there is no warmup run to size it from, and for a time reported with {@link measureTimed}. `prepare` and
 * `release` run untimed around every sample. The last result is kept in `globalThis.__benchmarkSink` so the
 * work cannot be removed as dead code.
 *
 * Security: `iteration`, `prepare` and `release` are caller code and run in this process with full
 * privileges.
 *
 * @param iteration - One operation; may be async. Return `measureTimed(ms)` to record a duration measured
 *   elsewhere.
 * @param options - Counts, hooks and instruments.
 * @returns One value per sample for wall time (ms), CPU time (ms) and heap change (bytes), plus the
 *   configuration used, including `batchSize` and `gcEnabled`.
 * @throws Whatever `iteration`, `prepare` or `release` throws. When `iteration` throws, `release` still runs, then the
 *   promise rejects with the operation's error; if `release` throws too, it rejects with an `AggregateError`
 *   holding both, operation first. Fix the operation and run again.
 * @example
 * ```ts
 * import { computeDurationStats, sample } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const result = await sample(() => [3, 1, 2].sort(), { targetDurationMs: 50, maxIterations: 10 })
 * console.log(computeDurationStats(result.wallMs, 2).iterations > 0) // true
 * ```
 *
 * @see {@link samplePaired}
 * @see {@link computeDurationStats}
 * @see {@link measureTimed}
 */
export function sample(
  iteration: () => unknown,
  options?: {
    warmupIterations?: number
    targetDurationMs?: number
    minIterations?: number
    maxIterations?: number
    minSampleMs?: number
    prepare?: () => unknown
    release?: () => unknown
    instruments?: {
      getNow: () => number
      getCpuUsage: (previous?: { user: number; system: number }) => { user: number; system: number }
      getHeapUsed: () => number
      collectGarbage: (() => void) | undefined
    }
  },
): Promise<{
  wallMs: number[]
  cpuMs: number[]
  heapDeltaBytes: number[]
  configuration: Record<string, unknown>
}>

/**
 * The default prices used to estimate cost, in US dollars.
 *
 * @remarks
 * `vCpuHourUsd` prices one vCPU-hour (0.04048), `gbSecondUsd` one GB-second (0.0000166667), and
 * `minMemoryMb` is the smallest memory (128 MB) a duration-priced platform reserves. They are published
 * list prices rounded for the model, so they are assumptions that change with time and region, and every
 * figure built from them is an estimate. The object is frozen; pass overrides to {@link estimateCost}
 * instead of changing it.
 *
 * @example
 * ```ts
 * import { DEFAULT_RATES } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(DEFAULT_RATES.minMemoryMb) // 128
 * ```
 *
 * @see {@link estimateCost}
 */
export const DEFAULT_RATES: { vCpuHourUsd: number; gbSecondUsd: number; minMemoryMb: number }
/**
 * Estimates what one million operations cost, from the median cost of one.
 *
 * @remarks
 * Two pricing shapes bracket the answer. `lowUsdPerMillion` is CPU-priced compute: CPU seconds times the
 * vCPU-hour rate. `highUsdPerMillion` is duration-and-memory-priced compute: wall seconds times the
 * reserved gigabytes (the heap, never below `minMemoryMb`) times the GB-second rate. CPU time can exceed
 * wall time, so "low" is not always the smaller figure. `opsPerSecondPerCore` is 1000 divided by the wall
 * time, and is `Infinity` at zero. The overrides are merged over {@link DEFAULT_RATES}; a rate set to
 * `undefined` keeps the default. Pure; never throws.
 *
 * @param operation - The median cost of one operation: wall and CPU time in milliseconds, and heap in
 *   bytes.
 * @param rates - Overrides for {@link DEFAULT_RATES}.
 * @returns Estimated dollars per one million operations at each shape, and the single-core throughput
 *   ceiling.
 * @example
 * ```ts
 * import { estimateCost, formatUsd } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const cost = estimateCost({ wallMs: 2, cpuMs: 1.5, heapBytes: 1024 * 1024 })
 * console.log(formatUsd(cost.lowUsdPerMillion), cost.opsPerSecondPerCore) // "$0.017" 500
 * ```
 *
 * @see {@link DEFAULT_RATES}
 * @see {@link formatUsd}
 */
export function estimateCost(
  operation: { wallMs: number; cpuMs: number; heapBytes?: number },
  rates?: Partial<{ vCpuHourUsd: number; gbSecondUsd: number; minMemoryMb: number }>,
): { lowUsdPerMillion: number; highUsdPerMillion: number; opsPerSecondPerCore: number }
/**
 * Formats a dollar amount compactly.
 *
 * @remarks
 * A value of one dollar or more shows two decimals, a value from one cent to one dollar shows three, and a
 * smaller value keeps two significant digits so amounts down to hundredths of a cent stay readable. A value
 * that is not finite gives `n/a`. A negative value is formatted as its size with a leading minus, for
 * example `-$0.500`.
 *
 * @param usd - A dollar amount.
 * @returns The text.
 * @example
 * ```ts
 * import { formatUsd } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatUsd(12.3456)) // "$12.35"
 * console.log(formatUsd(0.0004567)) // "$0.00046"
 * console.log(formatUsd(Number.NaN)) // "n/a"
 * ```
 *
 * @see {@link estimateCost}
 */
export function formatUsd(usd: number): string

/**
 * The version of the results file shape, currently 4.
 *
 * @remarks
 * {@link runSuite} writes it to `metadata.schemaVersion`, and {@link validateResults} refuses a results
 * file whose value differs.
 *
 * @example
 * ```ts
 * import { RESULTS_SCHEMA_VERSION } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(RESULTS_SCHEMA_VERSION) // 4
 * ```
 *
 * @see {@link validateResults}
 */
export const RESULTS_SCHEMA_VERSION: number
/**
 * Says how closely a measured growth class agrees with the documented one.
 *
 * @remarks
 * Classes are compared by their distance in the order of {@link COMPLEXITY_NOTATION}. The same class is
 * `matches`. Neighbouring classes are `close`, since a bounded ladder cannot reliably tell constant from
 * logarithmic or linear from linearithmic. Two or more apart is `differs`. A measurement of `null` (no
 * class could be fitted) is `unknown`. Only `differs` fails the complexity gate. A class name outside
 * {@link ComplexityClass} gives a meaningless distance, so pass only valid names.
 *
 * @param measured - The measured class, or `null`.
 * @param expected - The documented class.
 * @returns The agreement.
 * @example
 * ```ts
 * import { judgeAgreement } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(judgeAgreement("linear", "linear")) // "matches"
 * console.log(judgeAgreement("linearithmic", "linear")) // "close"
 * console.log(judgeAgreement("quadratic", "linear")) // "differs"
 * console.log(judgeAgreement(null, "linear")) // "unknown"
 * ```
 *
 * @see {@link ComplexityClass}
 * @see {@link analyze}
 */
export function judgeAgreement(
  measured: string | null,
  expected: string,
): "matches" | "close" | "differs" | "unknown"
/**
 * Derives the analyses from raw measurements: growth class per group, end-to-end overhead, each function's
 * contribution, cost, and coverage.
 *
 * @remarks
 * Pure; exported so it can be tested directly. {@link runSuite} calls it and stores the result under
 * `analysis`. Each group is classified from its completed tiers. The overhead at a size is the median
 * per-pair difference when the with-package side was measured paired, and otherwise the difference of the
 * two medians, never below zero. A function's contribution multiplies its own time by how often one
 * operation calls it, subtracts the time of the functions it names in `inEndToEnd.includes`, and takes its
 * share of the operation's total. The `cost` section reports the tier nearest the suite's typical size and
 * the largest tier.
 *
 * @param input - The suite, its raw `results`, the tiers measured, and optional cost-rate overrides.
 * @returns `complexity`, `endToEnd`, `contribution`, `cost` and `coverage`.
 * @throws TypeError when `suite` or `results` is not the shape {@link runSuite} produces. Pass a suite from
 *   {@link defineSuite} and results from {@link runSuite}.
 * @example
 * ```ts
 * import { analyze } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const suite = { workload: { unit: "record", typicalN: 20 }, functions: [] }
 * const analysis = analyze({ suite, results: {}, tiers: [20, 40, 80, 160] })
 * console.log(analysis.endToEnd.length) // 0
 * ```
 *
 * @see {@link runSuite}
 */
export function analyze(input: {
  suite: any
  results: any
  tiers: readonly number[]
  rates?: object
}): any
/**
 * Runs a defined suite and returns the results object.
 *
 * @remarks
 * The results hold raw per-tier measurements for every group (the end-to-end baseline and with-package
 * pair, then each function, variant and swept variable), plus an `analysis` section from {@link analyze}.
 * The end-to-end pair is sampled interleaved. A tier whose operation throws is recorded with
 * `status: "failed"` and its error; the run goes on and the promise does not reject for it.
 *
 * Options: `quick` swaps in {@link QUICK_TIERS} and short sampling (`targetDurationMs` 80, `maxIterations`
 * 20); `tiers` and `sampling`, when given, take precedence over that; `only` limits the run to the listed
 * function ids, and `"end-to-end"` names the pair (an empty list runs everything); `rates` overrides
 * {@link DEFAULT_RATES}; `root` (default the working directory) is where the git state and the
 * `bundleFiles` are read from; `onProgress` is told each group and size as it starts; `now` (default a new
 * `Date`) supplies the clock for the timing metadata.
 *
 * Reads and runs: it executes the suite's own `setup`, `run` and `teardown` in this process, so run only a
 * suite you trust. It collects the machine description (including the physical core count, read with
 * `sysctl` on macOS and from `/proc/cpuinfo` on Linux), runs `git` in `root` to record the commit, branch
 * and dirty state, and reads and gzips the `bundleFiles` under `root`. It writes no file: the caller writes
 * the returned object.
 *
 * @param suite - A suite returned by {@link defineSuite}.
 * @param options - Run controls.
 * @returns The complete results object (schema version {@link RESULTS_SCHEMA_VERSION}).
 * @throws TypeError when `suite` is not a suite from {@link defineSuite}. Failures inside benchmarked
 *   functions are recorded in the results, not thrown.
 * @example
 * ```ts
 * import { QUICK_TIERS, defineSuite, runSuite, validateResults } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const suite = defineSuite({
 *   package: { name: "my-package" },
 *   workload: { unit: "record", description: "One record in the input list." },
 *   endToEnd: {
 *     purpose: "Shows what routing records through the package adds to a plain loop over them.",
 *     baseline: { description: "Loops over the records without the package.", run: () => 0 },
 *     withPackage: { description: "Handles the same records through the package.", run: () => 0 },
 *     variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *   },
 *   functions: [
 *     {
 *       id: "count",
 *       name: "count",
 *       why: "Counting is the one operation the package performs on every record.",
 *       poorPerformanceMeans: "A slow count delays every request that reads records.",
 *       expectedComplexity: "constant",
 *       complexityReason: "It returns a length and never looks at the records themselves.",
 *       variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *       run: () => 0,
 *     },
 *   ],
 * })
 * const results = await runSuite(suite, { quick: true, tiers: QUICK_TIERS.slice(0, 4), sampling: { targetDurationMs: 10 } })
 * console.log(validateResults(results)) // []
 * ```
 *
 * @see {@link defineSuite}
 * @see {@link analyze}
 * @see {@link validateResults}
 * @see {@link renderReport}
 */
export function runSuite(suite: any, options?: any): Promise<any>
/**
 * Renders a results object as the human-readable Markdown report.
 *
 * @remarks
 * The report leads with cost: what adopting the package adds to one operation, to a bill and to a cold
 * start. It then shows each function on its own and which functions make up the end-to-end total. Every
 * number is one run's measurement on one machine, and the report says so and warns against comparing it
 * with another machine's. Dollar figures are labelled order-of-magnitude estimates. `docsPath` is the
 * folder, relative to the report, that holds `READING-BENCHMARKS.md`; it defaults to the report's own
 * folder. The function returns a string and writes no file.
 *
 * @param results - A results object from {@link runSuite}.
 * @param suite - The suite that produced it, for the documentation text.
 * @param options - Where the reading guide lives.
 * @returns The Markdown report.
 * @throws TypeError when `results` lacks the `metadata` section {@link runSuite} writes. Pass a results
 *   object that passes {@link validateResults}.
 * @example
 * ```ts
 * import { renderReport, type Suite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * declare const results: unknown
 * declare const suite: Suite
 * const markdown = renderReport(results, suite, { docsPath: "docs" })
 * console.log(markdown.startsWith("# "))
 * ```
 *
 * @see {@link runSuite}
 * @see `benchmarks/READING-BENCHMARKS.md`
 */
export function renderReport(results: any, suite: any, options?: { docsPath?: string }): string
/**
 * Formats a duration in milliseconds compactly.
 *
 * @remarks
 * Under one millisecond it shows microseconds, from one millisecond to a second it shows milliseconds, and
 * above that it shows seconds, each to three significant digits. Zero is `0`. A value that is not finite is
 * `n/a`.
 *
 * @param ms - Milliseconds.
 * @returns The text.
 * @example
 * ```ts
 * import { formatMs } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatMs(0.25)) // "250 µs"
 * console.log(formatMs(12.5)) // "12.5 ms"
 * console.log(formatMs(2500)) // "2.50 s"
 * ```
 *
 * @see {@link formatBytes}
 */
export function formatMs(ms: number): string
/**
 * Formats a byte count compactly.
 *
 * @remarks
 * Under 1 KiB it shows bytes, under 1 MiB it shows KiB, and above that MiB (there is no larger unit). A
 * negative count, such as a heap change, keeps its sign. A value that is not finite is `n/a`.
 *
 * @param bytes - A byte count.
 * @returns The text.
 * @example
 * ```ts
 * import { formatBytes } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatBytes(512)) // "512 B"
 * console.log(formatBytes(1536)) // "1.5 KiB"
 * console.log(formatBytes(-2 * 1024 * 1024)) // "-2.0 MiB"
 * ```
 *
 * @see {@link formatMs}
 */
export function formatBytes(bytes: number): string
/**
 * Checks a parsed `results.json` against the shape the kit writes.
 *
 * @remarks
 * Everything that reads results (the history, the pull-request summary, the history page and the contract
 * checks) relies on this shape, so it returns every departure from it instead of stopping at the first. The
 * input may be any value; a non-object gives one problem. It checks `metadata` (the schema version must
 * equal {@link RESULTS_SCHEMA_VERSION}), each group's `area` and tiers, each completed tier's duration
 * statistics, each failed tier's error message, and the presence of the `analysis` sections. Pure; never
 * throws.
 *
 * @param results - A parsed results file.
 * @returns Every way it departs from the documented shape; empty when valid.
 * @example
 * ```ts
 * import { validateResults } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(validateResults("not results")) // ["results must be an object."]
 * ```
 *
 * @see {@link runSuite}
 * @see {@link RESULTS_SCHEMA_VERSION}
 */
export function validateResults(results: unknown): string[]
