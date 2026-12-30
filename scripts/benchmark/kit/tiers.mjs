// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The one standard size ladder every benchmark is measured on. The sizes double (the last step aside from
// rounding), so a log-log fit has enough spread to tell the classes apart. `validateTiers` refuses a ladder
// with fewer than four sizes, or one that is not strictly ascending positive integers. Names are `n<size>`, so
// a tier is self-describing in any table or history file. `QUICK_TIERS` is the short prefix `--quick` runs use.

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
export const STANDARD_TIERS = Object.freeze([20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240])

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
export const QUICK_TIERS = Object.freeze(STANDARD_TIERS.slice(0, 5))

/**
 * Names a tier from its size, for example `n640`.
 *
 * @remarks
 * The name is `n` plus the size, so a tier is self-describing in a table or history file.
 * {@link validateResults} expects tier names of the form `n<digits>`.
 *
 * @param {number} size - a tier size.
 * @returns {string} the tier's name, e.g. `n640`.
 * @example
 * ```ts
 * import { formatTierName } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatTierName(640)) // "n640"
 * ```
 *
 * @see {@link STANDARD_TIERS}
 */
export function formatTierName(size) {
  return `n${String(size)}`
}

/**
 * Checks a list of tier sizes.
 *
 * @remarks
 * A valid list has at least four sizes, all positive integers, in strictly ascending order; fewer points
 * cannot support a growth-rate estimate. A list that is not an array, or has fewer than four sizes, gives
 * one problem and stops. Pure; never throws.
 *
 * @param {readonly number[]} tiers - candidate sizes.
 * @returns {string[]} problems; empty when valid.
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
export function validateTiers(tiers) {
  const problems = []
  if (!Array.isArray(tiers) || tiers.length < 4) {
    problems.push(
      "tiers must list at least 4 sizes, or the growth rate (big-O) cannot be estimated. Add more sizes",
    )
    return problems
  }
  if (!tiers.every((size) => Number.isInteger(size) && size > 0)) {
    problems.push("tiers must all be positive integers. Replace the others with positive integers")
  }
  if (tiers.some((size, index) => size <= tiers[index - 1])) {
    problems.push("tiers must be strictly ascending. Sort them and remove duplicates")
  }
  return problems
}
