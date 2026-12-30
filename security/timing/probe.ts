// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `probeTiming`: an on-demand measurement of whether a comparison exits early.
 */

/** The spread of one group of timings, in nanoseconds per call. */
export interface TimingGroup {
  readonly median: number
  readonly q1: number
  readonly q3: number
  /** The interquartile range, `q3 - q1`. */
  readonly iqr: number
}

/** What {@link probeTiming} measured. */
export interface TimingReport {
  /** How the numbers were produced, in one sentence. */
  readonly method: string
  /** The number of measured pairs (after warm-up). */
  readonly samples: number
  /** The calls of `compare` inside each timed measurement. */
  readonly callsPerSample: number
  /** Inputs that differ from the secret in the first byte. */
  readonly first: TimingGroup
  /** Inputs that differ from the secret in the last byte. */
  readonly last: TimingGroup
  /** `last.median - first.median`: positive when the last-byte input took longer, as an early exit would. */
  readonly medianDifferenceNs: number
  /** The mean of the two interquartile ranges. */
  readonly pooledIqrNs: number
  /** Of the pairs whose two timings differ, the share where the last-byte input was slower. */
  readonly lastSlowerFraction: number
  /** The sign-test z score for that share against one half. */
  readonly signTestZ: number
  readonly verdict: "early-exit-likely" | "no-difference-found" | "inconclusive"
  /** The verdict in plain words, with what it does not show. */
  readonly summary: string
}

/** Options of {@link probeTiming}. */
export interface TimingProbeOptions {
  /** The comparison under test, taking a candidate with the secret's length. The result is ignored. */
  readonly compare: (candidate: string | Uint8Array) => unknown
  /** The secret the comparison holds, at least two bytes or characters. */
  readonly secret: string | Uint8Array
  /** The number of interleaved pairs to measure. Default 5000. */
  readonly samples?: number
  /** Calls of `compare` inside each timed measurement, to lift a fast compare above timer resolution. Default 20. */
  readonly callsPerSample?: number
  /** Pairs run and thrown away first. Default 500. */
  readonly warmup?: number
}

function getQuantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const at = (sorted.length - 1) * q
  const lo = Math.floor(at)
  const hi = Math.ceil(at)
  return (sorted[lo] ?? 0) + ((sorted[hi] ?? 0) - (sorted[lo] ?? 0)) * (at - lo)
}

function group(values: readonly number[]): TimingGroup {
  const sorted = [...values].sort((a, b) => a - b)
  const q1 = getQuantile(sorted, 0.25)
  const q3 = getQuantile(sorted, 0.75)
  return { median: getQuantile(sorted, 0.5), q1, q3, iqr: q3 - q1 }
}

function getDiffering(secret: string | Uint8Array, at: number): string | Uint8Array {
  if (typeof secret === "string") {
    const replacement = secret[at] === "x" ? "y" : "x"
    return `${secret.slice(0, at)}${replacement}${secret.slice(at + 1)}`
  }
  const copy = new Uint8Array(secret)
  copy[at] = ((copy[at] ?? 0) + 1) & 255
  return copy
}

/**
 * Measures whether `compare` takes longer when the first differing byte comes later.
 *
 * Method: build two candidates of the secret's length, one that differs in the first byte and one in the last. Time
 * them in interleaved pairs (the order within a pair alternates), after a warm-up, with `performance.now()`. Report
 * each group's median and interquartile range, and a paired sign test.
 *
 * This is an on-demand measurement, not a CI gate. A shared CI runner has noisy neighbours, CPU frequency changes
 * and scheduler jitter that move a timing by more than the effect being looked for, so the verdict can flip with
 * no change to the code. The gate for timing-safe comparison is `scanTimingCompares`. Run this on a quiet
 * machine, repeat it, and read the spread. "No difference found" does not prove the comparison is constant-time:
 * it says this method found nothing at this sample size.
 *
 * @param options - the comparison, the secret and the sample count. See {@link TimingProbeOptions}.
 * @returns the measurements and a plain verdict.
 * @example
 * ```ts
 * const report = await probeTiming({ compare: (guess) => check(guess), secret: "correct-horse-battery", samples: 20_000 })
 * console.log(report.verdict, report.summary)
 * ```
 */
export async function probeTiming(options: TimingProbeOptions): Promise<TimingReport> {
  const samples = options.samples ?? 5000
  const calls = options.callsPerSample ?? 20
  const warmup = options.warmup ?? 500
  const length = options.secret.length
  const method =
    "Interleaved pairs of inputs that differ from the secret in the first byte and in the last byte, order alternating per pair, timed with performance.now() over repeated calls after a warm-up; medians, interquartile ranges and a paired sign test."
  if (length < 2)
    throw new RangeError("timingProbe needs a secret of at least two bytes or characters")
  const early = getDiffering(options.secret, 0)
  const late = getDiffering(options.secret, length - 1)
  const time = async (candidate: string | Uint8Array): Promise<number> => {
    const start = performance.now()
    for (let i = 0; i < calls; i += 1) await options.compare(candidate)
    return ((performance.now() - start) * 1e6) / calls
  }
  const firstTimes: number[] = []
  const lastTimes: number[] = []
  for (let i = 0; i < warmup + samples; i += 1) {
    let a: number
    let b: number
    if (i % 2 === 0) {
      a = await time(early)
      b = await time(late)
    } else {
      b = await time(late)
      a = await time(early)
    }
    if (i >= warmup) {
      firstTimes.push(a)
      lastTimes.push(b)
    }
  }
  const first = group(firstTimes)
  const last = group(lastTimes)
  let slower = 0
  let faster = 0
  for (const [i, a] of firstTimes.entries()) {
    const b = lastTimes[i] ?? a
    if (b > a) slower += 1
    else if (b < a) faster += 1
  }
  const decided = slower + faster
  const lastSlowerFraction = decided === 0 ? 0.5 : slower / decided
  const signTestZ = decided === 0 ? 0 : (slower - decided / 2) / (Math.sqrt(decided) / 2)
  const medianDifferenceNs = last.median - first.median
  const pooledIqrNs = (first.iqr + last.iqr) / 2
  let verdict: TimingReport["verdict"]
  let summary: string
  if (samples < 200 || decided < samples / 2) {
    verdict = "inconclusive"
    summary =
      samples < 200
        ? `Only ${String(samples)} pairs: too few to say anything. Use at least 200, preferably thousands.`
        : "Most pairs timed the same: the timer is too coarse for this comparison. Raise callsPerSample."
  } else if (medianDifferenceNs > 0 && signTestZ > 4) {
    verdict = "early-exit-likely"
    summary = `The last-byte input was slower in ${String(Math.round(lastSlowerFraction * 100))}% of the differing pairs (median ${medianDifferenceNs.toFixed(1)} ns slower, pooled IQR ${pooledIqrNs.toFixed(1)} ns). That fits a comparison that stops at the first differing byte. Replace it with crypto.timingSafeEqual and measure again.`
  } else {
    verdict = "no-difference-found"
    summary = `No consistent difference between first-byte and last-byte inputs at ${String(samples)} pairs (median difference ${medianDifferenceNs.toFixed(1)} ns, pooled IQR ${pooledIqrNs.toFixed(1)} ns). This does not prove the comparison is constant-time.`
  }
  return {
    method,
    samples,
    callsPerSample: calls,
    first,
    last,
    medianDifferenceNs,
    pooledIqrNs,
    lastSlowerFraction,
    signTestZ,
    verdict,
    summary,
  }
}
