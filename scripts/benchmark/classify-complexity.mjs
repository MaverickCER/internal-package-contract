// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// How a benchmark group's growth class (big-O) is fitted from its measurements, and when two fits count as a
// shift. Used by the kit's analysis, the gates, the complexity-gain check, and the summary and page renderers.
//
// A tier's size is the sum of its `inputs` numeric values, never a tier name or position. A tier without a
// positive size or a positive `medianMs` is left out, with the reason recorded (`getDiscardedTiers`). Fewer than
// two usable tiers gives `reason: "insufficient-data"`; all at one size gives `"no-size-variation"`.
//
// The exponent `p` of `medianMs ~ size^p` is the least-squares slope of ln(medianMs) against ln(size). It is
// fitted on the largest `FIT_WINDOW` sizes only: a fixed per-call overhead dominates the small end and would
// report a linear function as logarithmic. A fit whose R-squared is below `MIN_R_SQUARED` gets no class
// (`reason: "poor-fit"`). A group whose timings barely move is flat and keeps its class whatever the fit.
// `p` is then snapped to the nearest class anchor; a tie goes to the cheaper class.
//
// A shift (`detectComplexityShift`) needs three things. Both fits have a class, the classes differ, and the
// exponents are at least `SHIFT_MARGIN` apart. A label that flips at a boundary on noise alone is not a shift.
// A group with no previous fit reports no shift, which is not a claim that nothing changed.
//
// Known limit: constant against logarithmic, and linear against linearithmic, are the closest anchors. They
// are the least reliable to tell apart on a bounded ladder. The kit's `judgeAgreement` calls neighbouring classes
// "close" for that reason, and only two or more classes apart fails the complexity gate.

/** In size order, cheapest ("constant") to worst ("cubic-or-worse"). */
export const COMPLEXITY_CLASSES = Object.freeze([
  "constant",
  "logarithmic",
  "linear",
  "linearithmic",
  "quadratic",
  "cubic-or-worse",
])

/**
 * The exponent `p` such that `medianMs ~ size^p` a "clean" example of each class would produce. An
 * n*log(n) cost is not a power law, so `linearithmic` takes 1.2: the exponent it shows over typical
 * tier ratios (5x-20x). See the module comment's "linear vs linearithmic" limitation.
 * `cubic-or-worse`'s 3 is an anchor, not a ceiling. Any `p` past the quadratic/cubic midpoint (2.5)
 * snaps here, however much higher it is.
 */
const CLASS_ANCHORS = Object.freeze([
  { complexityClass: "constant", exponent: 0 },
  { complexityClass: "logarithmic", exponent: 0.3 },
  { complexityClass: "linear", exponent: 1 },
  { complexityClass: "linearithmic", exponent: 1.2 },
  { complexityClass: "quadratic", exponent: 2 },
  { complexityClass: "cubic-or-worse", exponent: 3 },
])

/**
 * Sum of every finite numeric value in an `inputs` object. It is deliberately
 * generic over its keys (never `inputs.variables` or `inputs.itemCount`
 * specifically), per data-cap's own "two independent axes" design. Whatever
 * axis a given group actually varies along, its total is still a single
 * comparable scalar this way. Returns `undefined` for a missing/non-object
 * `inputs`, or one with no finite-numeric values at all.
 */
export function getInputTotal(inputs) {
  if (!inputs) return undefined
  // `Number.isFinite` is false for anything that is not a finite number, strings included.
  const values = Object.values(inputs).filter((value) => Number.isFinite(value))
  if (values.length === 0) return undefined
  return values.reduce((sum, value) => sum + value, 0)
}

/**
 * Builds a size-ordered series from a group's `{ tierName: { medianMs,
 * inputs? } }` measurements (the shape shared by a normalized results.json:
 * see lib/results.mjs's `getResultsToMeasurements`; and a history entry's
 * own `measurements[group]`). Excludes any tier without a positive `inputs` total or a positive
 * finite `medianMs`. The module comment's "insufficient-data" and "no-size-variation" limitations
 * say what happens once too few points remain.
 */
export function buildSizeSeries(tiers) {
  const points = []
  for (const [tier, measurement] of Object.entries(tiers ?? {})) {
    const size = getInputTotal(measurement?.inputs)
    const medianMs = measurement?.medianMs
    if (!(size > 0)) continue
    if (!Number.isFinite(medianMs) || !(medianMs > 0)) continue
    points.push({ tier, size, medianMs })
  }
  points.sort((a, b) => a.size - b.size)
  return points
}

/**
 * Why each tier that {@link buildSizeSeries} leaves out was left out, so a group whose big-O could not be
 * determined can say what to fix.
 * @param {Record<string, { medianMs?: number, inputs?: Record<string, unknown> }> | undefined} tiers - the same measurements.
 * @returns {{ tier: string, why: string }[]} one entry per unusable tier, in the order given.
 */
export function getDiscardedTiers(tiers) {
  const discarded = []
  for (const [tier, measurement] of Object.entries(tiers ?? {})) {
    if (!(getInputTotal(measurement?.inputs) > 0)) {
      discarded.push({ tier, why: "it recorded no size" })
    } else if (!(Number.isFinite(measurement.medianMs) && measurement.medianMs > 0)) {
      discarded.push({ tier, why: "its time was zero, below the timer's resolution" })
    }
  }
  return discarded
}

/**
 * Least-squares slope of ln(medianMs) against ln(size) across `series` (already filtered to
 * positive size/medianMs by `buildSizeSeries`). Returns `null` for fewer than 2 points, or when
 * every point shares one size. With no x-axis variance the slope is undefined, not infinite or
 * zero. For exactly 2 points this equals the pairwise ratio `ln(T2/T1) / ln(N2/N1)`.
 */
export function estimateGrowthExponent(series) {
  if (!Array.isArray(series)) return null

  const xs = series.map((point) => Math.log(point.size))
  const ys = series.map((point) => Math.log(point.medianMs))
  const n = xs.length
  const xMean = xs.reduce((a, b) => a + b, 0) / n
  const yMean = ys.reduce((a, b) => a + b, 0) / n

  // Fewer than two points, or every point at one size, leaves no x-axis variance to fit a slope to.
  // The y deviations sum to zero, so weighting them by x gives the same covariance as by x - xMean.
  const numerator = xs.reduce((sum, x, i) => sum + x * (ys[i] - yMean), 0)
  const denominator = xs.reduce((sum, x) => sum + (x - xMean) ** 2, 0)

  if (denominator === 0) return null
  return numerator / denominator
}

/**
 * How many of the LARGEST sizes the exponent is fitted on once a ladder is longer than this. A real
 * cost is `fixed overhead + work(n)`. Fitted across every size, the fixed per-call overhead
 * dominates the small end. A function that is linear for large inputs then reads as "logarithmic".
 * The large end is where the algorithm shows, so that is what is fitted.
 */
export const FIT_WINDOW = 5

/** The lowest R-squared of the log-log fit that still counts as a measurement of a growth rate. */
export const MIN_R_SQUARED = 0.8

/**
 * A ratio between the slowest and fastest tier below which the group is flat. With that little
 * movement, noise rather than growth dominates the fit and R-squared is meaningless.
 */
const FLAT_RATIO = 1.5

/**
 * Fits the growth exponent on the largest {@link FIT_WINDOW} sizes of `series`, or all of them on a
 * shorter ladder. Also says how well a power law describes them.
 * @param {readonly { size: number, medianMs: number }[]} series - ascending by size, positive values.
 * @returns {{ exponent: number, rSquared: number, flat: boolean, points: number } | null} `null` when no slope exists.
 */
export function getFitGrowth(series) {
  const window = series.slice(-FIT_WINDOW)
  const exponent = estimateGrowthExponent(window)
  if (exponent === null) return null
  const xs = window.map((point) => Math.log(point.size))
  const ys = window.map((point) => Math.log(point.medianMs))
  const xMean = xs.reduce((a, b) => a + b, 0) / xs.length
  const yMean = ys.reduce((a, b) => a + b, 0) / ys.length
  const intercept = yMean - exponent * xMean
  const residual = xs.reduce((sum, x, i) => sum + (ys[i] - (intercept + exponent * x)) ** 2, 0)
  const total = ys.reduce((sum, y) => sum + (y - yMean) ** 2, 0)
  const rSquared = total === 0 ? 1 : 1 - residual / total
  const times = window.map((point) => point.medianMs)
  const flat = Math.max(...times) / Math.min(...times) < FLAT_RATIO
  return { exponent, rSquared, flat, points: window.length }
}

/**
 * Nearest-anchor snap of a growth exponent to one of COMPLEXITY_CLASSES.
 * CLASS_ANCHORS is ascending, and ties are broken toward the FIRST (lower,
 * simpler) anchor found at the minimum distance. An exact midpoint between two classes snaps to the
 * cheaper one. The label is then never scarier than the data supports. The strict `<` below, not
 * `<=`, keeps the lower anchor as the incumbent on a tie.
 */
export function getSnapExponentToClass(exponent) {
  const getDistance = (anchor) => Math.abs(exponent - anchor.exponent)
  return CLASS_ANCHORS.reduce((best, anchor) =>
    getDistance(anchor) < getDistance(best) ? anchor : best,
  ).complexityClass
}

/**
 * Full classification of one group's tier measurements: builds the series, estimates the exponent,
 * and snaps it to a class. `points` in the result is how many tiers survived filtering. A caller
 * can show it as confidence: 2 points is the minimum, and more is better.
 */
export function classifyGroup(tiers) {
  const series = buildSizeSeries(tiers)
  if (series.length < 2) {
    return {
      complexityClass: null,
      exponent: null,
      points: series.length,
      reason: "insufficient-data",
      discarded: getDiscardedTiers(tiers),
    }
  }

  const fit = getFitGrowth(series)
  if (fit === null) {
    return {
      complexityClass: null,
      exponent: null,
      points: series.length,
      reason: "no-size-variation",
      size: series[0].size,
    }
  }

  // A group that barely moves is flat, whatever its R-squared. One that moves off a power law (a
  // step, a cache cliff) gets no class, because the data does not support one.
  // Stryker disable next-line EqualityOperator: an R-squared computed from logarithms of real timings is never exactly MIN_R_SQUARED, so `<` and `<=` cannot disagree
  if (!fit.flat && fit.rSquared < MIN_R_SQUARED) {
    return {
      complexityClass: null,
      exponent: fit.exponent,
      points: series.length,
      rSquared: fit.rSquared,
      reason: "poor-fit",
    }
  }

  return {
    complexityClass: getSnapExponentToClass(fit.exponent),
    exponent: fit.exponent,
    points: series.length,
    rSquared: fit.rSquared,
  }
}

/**
 * How far the fitted exponent must move, in addition to the class changing, before a shift is reported.
 * Classes are anchors on a line (0, 0.3, 1, 1.2, 2, 3). A group whose exponent sits near the midpoint
 * of two of them changes label on a shift of a few hundredths. Measured on real CI runs, an exponent of
 * 1.13 became 1.03 (`linearithmic` to `linear`) with nothing but run-to-run noise. A real change of
 * algorithm moves the exponent by about a whole class gap (linear to quadratic is ~1.0). Requiring
 * 0.25 keeps those shifts and drops the label flips that are only noise at a boundary.
 */
export const SHIFT_MARGIN = 0.25

/** Whether two fitted exponents are at least {@link SHIFT_MARGIN} apart (the boundary itself counts). */
export function getMovedByMargin(previousExponent, currentExponent) {
  return Math.abs(previousExponent - currentExponent) >= SHIFT_MARGIN
}

/**
 * Diffs a group's previous (history) vs current (fresh run) tier measurements. `shifted` is true
 * only when BOTH classifications succeeded AND their exponents differ by at least
 * {@link SHIFT_MARGIN}. The module comment's "known limitations" say why a `null` on either side
 * never counts as a shift.
 */
export function detectComplexityShift(previousTiers, currentTiers) {
  const previous = classifyGroup(previousTiers ?? {})
  const current = classifyGroup(currentTiers ?? {})
  return {
    shifted:
      previous.complexityClass !== null &&
      current.complexityClass !== null &&
      previous.complexityClass !== current.complexityClass &&
      getMovedByMargin(previous.exponent, current.exponent),
    previousClass: previous.complexityClass,
    currentClass: current.complexityClass,
    previousExponent: previous.exponent,
    currentExponent: current.exponent,
  }
}
