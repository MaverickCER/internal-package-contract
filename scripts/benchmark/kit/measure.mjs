// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Timing and memory sampling. Node builtins only; nothing under test is imported.
//
// Every sample records three things, because they answer three different cost questions:
//   - wall time; what a caller waits (latency; what duration-priced platforms bill for)
//   - CPU time; what the machine works (what CPU-priced platforms bill for)
//   - heap delta; how much memory the operation leaves allocated
//
// Operations too fast for the clock to resolve are repeated inside one sample and divided back out. A
// sub-microsecond function still gets a usable figure that way. `global.gc()` runs before each counted sample
// when Node was started with `--expose-gc`, which run-suite.mjs arranges.

/**
 * Reads this process's memory use.
 *
 * @remarks
 * The figures come from `process.memoryUsage()`, in bytes: resident set size and heap in use. The call
 * reads only the current process.
 *
 * @returns {{ rssBytes: number, heapUsedBytes: number }} a snapshot of this process's memory.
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
export function captureMemory() {
  const memory = process.memoryUsage()
  return { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed }
}

/**
 * The nearest-rank percentile of a sorted list.
 *
 * @remarks
 * The index is `floor(p × length)`, kept inside the list. The list must already be in ascending order; the
 * function does not sort or check. An empty list gives 0.
 *
 * @param {readonly number[]} sorted - ascending values.
 * @param {number} p - percentile in 0..1.
 * @returns {number} the nearest-rank percentile (0 for an empty list).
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
export function computePercentile(sorted, p) {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
}

/**
 * Summarizes raw per-iteration durations.
 *
 * @remarks
 * The input is not changed; the function sorts a copy. Pure; never throws. See {@link DurationStats} for
 * how each figure is computed.
 *
 * @param {readonly number[]} values - raw per-iteration values.
 * @param {number} warmupIterations - how many discarded warmup runs preceded them.
 * @returns {{ minMs: number, medianMs: number, p95Ms: number, maxMs: number, stdDevMs: number, iterations: number, warmupIterations: number }}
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
export function computeDurationStats(values, warmupIterations) {
  const sorted = [...values].sort((a, b) => a - b)
  const count = sorted.length
  // An empty list divides by 1, not 0: its sums are 0, so its mean and variance are 0, not NaN.
  const divisor = count || 1
  const mean = sorted.reduce((sum, value) => sum + value, 0) / divisor
  const variance = sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / divisor
  return {
    minMs: sorted[0] ?? 0,
    medianMs: computePercentile(sorted, 0.5),
    p95Ms: computePercentile(sorted, 0.95),
    maxMs: sorted[count - 1] ?? 0,
    stdDevMs: Math.sqrt(variance),
    iterations: count,
    warmupIterations,
  }
}

const TIMED = Symbol.for("internal-package-contract.benchmark.timed")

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
 * @param {number} ms - the duration to record, in milliseconds.
 * @returns {object} a marker the sampler recognizes.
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
export function measureTimed(ms) {
  return { [TIMED]: ms }
}

/** Upper bound on how many back-to-back repetitions one sample may be batched into. */
const MAX_BATCH = 100_000

/**
 * @typedef {object} Instruments
 * @property {() => number} getNow - a high-resolution clock in milliseconds.
 * @property {(previous?: { user: number, system: number }) => { user: number, system: number }} getCpuUsage - CPU time in microseconds, since `previous` when given.
 * @property {() => number} getHeapUsed - bytes of heap in use.
 * @property {(() => void) | undefined} collectGarbage - forces a collection, when node was started with `--expose-gc`.
 */

/** @returns {Instruments} the real clock, CPU counter, heap gauge and collector of this process. */
function getRealInstruments() {
  return {
    getNow: () => performance.now(),
    getCpuUsage: (previous) => process.cpuUsage(previous),
    getHeapUsed: () => process.memoryUsage().heapUsed,
    collectGarbage: typeof global.gc === "function" ? global.gc : undefined,
  }
}

/**
 * Samples one operation repeatedly and returns per-operation wall time, CPU time and heap change.
 *
 * @remarks
 * The operation runs `warmupIterations` discarded times, then in counted samples until `targetDurationMs`
 * of wall time has passed or `maxIterations` is reached, never fewer than `minIterations`. Defaults:
 * `warmupIterations` 2, `targetDurationMs` 300, `minIterations` 5, `maxIterations` 60, `minSampleMs` 1.
 * `gc()` runs before each counted sample when Node was started with
 * `--expose-gc`, so one sample's garbage is not billed to the next.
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
 * @param {() => unknown} iteration - one operation; may be async. Return `measureTimed(ms)` to record a duration measured elsewhere; any other returned value (numbers included) is kept alive so the engine cannot optimize the work away.
 * @param {{ warmupIterations?: number, targetDurationMs?: number, minIterations?: number, maxIterations?: number, minSampleMs?: number, prepare?: () => unknown, release?: () => unknown, instruments?: Instruments }} [options] - `prepare`/`release` run untimed around every sample (fresh state per sample); `instruments` replaces the real clock and gauges (for tests).
 * @returns {Promise<{ wallMs: number[], cpuMs: number[], heapDeltaBytes: number[], configuration: object }>} per-operation values, one per sample.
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
/**
 * Runs a sample's `release` after its operation threw, then rethrows, so a fresh-state teardown runs on failure too.
 *
 * @param {(() => unknown) | undefined} release - the sample's teardown, if any.
 * @param {unknown} error - what the operation threw.
 * @returns {Promise<never>} never resolves normally.
 * @throws The operation's error. When `release` also throws, an `AggregateError` holding both, operation first.
 */
async function releaseAfterFailure(release, error) {
  try {
    await release?.()
  } catch (releaseError) {
    throw new AggregateError(
      [error, releaseError],
      "The benchmark operation threw, and so did its release. Fix the operation first, then the release.",
      { cause: releaseError },
    )
  }
  throw error
}

export async function sample(iteration, options = {}) {
  const warmupIterations = options.warmupIterations ?? 2
  const targetDurationMs = options.targetDurationMs ?? 300
  const minIterations = options.minIterations ?? 5
  const maxIterations = options.maxIterations ?? 60
  const minSampleMs = options.minSampleMs ?? 1
  const { getNow, getCpuUsage, getHeapUsed, collectGarbage } =
    options.instruments ?? getRealInstruments()
  let batch = 1
  const batchable = options.prepare === undefined

  const getOnce = async () => {
    await options.prepare?.()
    collectGarbage?.()
    const heapBefore = getHeapUsed()
    const cpuBefore = getCpuUsage()
    const start = getNow()
    let returned
    // Counted by the length of `Array(batch)`, not a counter variable. With no increment to get
    // wrong, the loop always ends.
    try {
      for (const repetition of Array(batch).keys()) {
        void repetition
        returned = await iteration()
      }
    } catch (error) {
      await releaseAfterFailure(options.release, error)
    }
    const wall = getNow() - start
    const cpu = getCpuUsage(cpuBefore)
    const reportedMs =
      batch === 1 &&
      typeof returned === "object" &&
      returned !== null &&
      TIMED in returned &&
      Number.isFinite(returned[TIMED])
        ? returned[TIMED]
        : undefined
    const heapAfter = getHeapUsed()
    // Keep the last result reachable so the work cannot be dead-code-eliminated.
    globalThis["__benchmarkSink"] = returned
    await options.release?.()
    return {
      wallMs: reportedMs ?? wall / batch,
      cpuMs: (cpu.user + cpu.system) / 1000 / batch,
      heapDeltaBytes: (heapAfter - heapBefore) / batch,
      raw: wall,
    }
  }

  let calibrationMs = 0
  for (const warmup of Array(warmupIterations).keys()) {
    void warmup
    calibrationMs = (await getOnce()).raw
  }
  if (batchable && calibrationMs > 0 && calibrationMs < minSampleMs) {
    batch = Math.min(MAX_BATCH, Math.ceil(minSampleMs / calibrationMs))
    await getOnce()
  }

  const wallMs = []
  const cpuMs = []
  const heapDeltaBytes = []
  const startedAt = getNow()
  for (const taken of Array(maxIterations).keys()) {
    // Past `minIterations` samples, stop once the time budget is spent.
    if (taken >= minIterations && getNow() - startedAt >= targetDurationMs) break
    const result = await getOnce()
    wallMs.push(result.wallMs)
    cpuMs.push(result.cpuMs)
    heapDeltaBytes.push(result.heapDeltaBytes)
  }

  return {
    wallMs,
    cpuMs,
    heapDeltaBytes,
    configuration: {
      targetDurationMs,
      minIterations,
      maxIterations,
      warmupIterations,
      minSampleMs,
      batchSize: batch,
      gcEnabled: Boolean(collectGarbage),
    },
  }
}

/**
 * Two-sided 95% Student t quantiles by degrees of freedom 1..30; the normal quantile past that.
 * Used for the confidence interval of a paired difference, where the sample is small by design.
 */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
]

/**
 * Summarizes the per-pair differences of two interleaved sides.
 *
 * @remarks
 * Each difference is the second side's time minus the first's. The input is not changed. An empty list
 * gives zeros and a `null` interval. Pure; never throws.
 *
 * @param {readonly number[]} differences - one per pair: the second side's time minus the first's.
 * @returns {{ pairs: number, medianMs: number, meanMs: number, stdDevMs: number, ci95Ms: number | null }}
 *   the paired difference's median and mean, its sample standard deviation, and the half-width of
 *   its 95% confidence interval (`null` below two pairs, where no interval exists).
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
export function computePairedStats(differences) {
  const sorted = [...differences].sort((a, b) => a - b)
  const pairs = sorted.length
  const mean = sorted.reduce((sum, value) => sum + value, 0) / (pairs || 1)
  // The sample variance (n - 1): the mean was estimated from the same pairs.
  const variance =
    pairs > 1 ? sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (pairs - 1) : 0
  const stdDevMs = Math.sqrt(variance)
  const t = pairs > 1 ? (T95[pairs - 2] ?? 1.96) : null
  return {
    pairs,
    medianMs: computePercentile(sorted, 0.5),
    meanMs: mean,
    stdDevMs,
    ci95Ms: t === null ? null : (t * stdDevMs) / Math.sqrt(pairs),
  }
}

/**
 * @typedef {object} PairedSide
 * @property {() => unknown} run - one operation; may be async; may return `measureTimed(ms)`.
 * @property {() => unknown} [prepare] - runs untimed before every sample of this side.
 * @property {() => unknown} [release] - runs untimed after every sample of this side.
 * @property {Instruments} [instruments] - this side's own clock and gauges (for tests); the shared ones otherwise.
 */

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
 * @param {{ a: PairedSide, b: PairedSide }} sides - the two operations.
 * @param {{ warmupIterations?: number, targetDurationMs?: number, minIterations?: number, maxIterations?: number, instruments?: Instruments }} [options] - counts are in pairs; one warmup pair by default.
 * @returns {Promise<{ a: { wallMs: number[], cpuMs: number[], heapDeltaBytes: number[] }, b: { wallMs: number[], cpuMs: number[], heapDeltaBytes: number[] }, differenceMs: number[], configuration: object }>}
 *   per-pair values for each side, the per-pair difference (b minus a) and how the sampling was configured.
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
export async function samplePaired(sides, options = {}) {
  const warmupIterations = options.warmupIterations ?? 1
  const targetDurationMs = options.targetDurationMs ?? 300
  const minIterations = options.minIterations ?? 5
  const maxIterations = options.maxIterations ?? 60
  const shared = options.instruments ?? getRealInstruments()

  const getOnce = async (side) => {
    const { getNow, getCpuUsage, getHeapUsed, collectGarbage } = side.instruments ?? shared
    await side.prepare?.()
    collectGarbage?.()
    const heapBefore = getHeapUsed()
    const cpuBefore = getCpuUsage()
    const start = getNow()
    let returned
    try {
      returned = await side.run()
    } catch (error) {
      await releaseAfterFailure(side.release, error)
    }
    const wall = getNow() - start
    const cpu = getCpuUsage(cpuBefore)
    const heapAfter = getHeapUsed()
    globalThis["__benchmarkSink"] = returned
    await side.release?.()
    const reportedMs =
      typeof returned === "object" &&
      returned !== null &&
      TIMED in returned &&
      Number.isFinite(returned[TIMED])
        ? returned[TIMED]
        : undefined
    return {
      wallMs: reportedMs ?? wall,
      cpuMs: (cpu.user + cpu.system) / 1000,
      heapDeltaBytes: heapAfter - heapBefore,
    }
  }

  for (const warmup of Array(warmupIterations).keys()) {
    void warmup
    await getOnce(sides.a)
    await getOnce(sides.b)
  }

  const a = { wallMs: [], cpuMs: [], heapDeltaBytes: [] }
  const b = { wallMs: [], cpuMs: [], heapDeltaBytes: [] }
  const differenceMs = []
  const startedAt = shared.getNow()
  for (const pair of Array(maxIterations).keys()) {
    if (pair >= minIterations && shared.getNow() - startedAt >= targetDurationMs) break
    // Every second pair runs in the opposite order, so a steady drift favours neither side.
    const order = pair % 2 === 0 ? ["a", "b"] : ["b", "a"]
    const taken = Object.create(null)
    for (const key of order) taken[key] = await getOnce(sides[key])
    for (const [key, into] of [
      ["a", a],
      ["b", b],
    ]) {
      into.wallMs.push(taken[key].wallMs)
      into.cpuMs.push(taken[key].cpuMs)
      into.heapDeltaBytes.push(taken[key].heapDeltaBytes)
    }
    differenceMs.push(taken.b.wallMs - taken.a.wallMs)
  }

  return {
    a,
    b,
    differenceMs,
    configuration: {
      targetDurationMs,
      minIterations,
      maxIterations,
      warmupIterations,
      interleaved: "abba",
      gcEnabled: Boolean(shared.collectGarbage),
    },
  }
}
