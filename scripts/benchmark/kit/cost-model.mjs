// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Turns measured time and memory into an estimated price. The question a reader asks of a benchmark is what
// it costs, not how many microseconds it takes.
//
// Two pricing shapes bracket the answer:
// - low: CPU-priced compute (a container or VM billed per vCPU-hour). CPU seconds are what is paid for.
// - high: duration-and-memory-priced compute (functions billed per GB-second). Wall seconds multiplied by
//   the memory the platform reserves, never less than its minimum.
// The default rates are published list prices rounded for the model. They are assumptions, change with time
// and region, and are overridable through `benchmark.config.json` -> `costRates`. Every dollar figure in a
// report is labelled an estimate for that reason.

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
export const DEFAULT_RATES = Object.freeze({
  vCpuHourUsd: 0.04048,
  gbSecondUsd: 0.0000166667,
  minMemoryMb: 128,
})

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
 * @param {{ wallMs: number, cpuMs: number, heapBytes?: number }} operation - the median cost of ONE operation.
 * @param {Partial<typeof DEFAULT_RATES>} [rates] - overrides for DEFAULT_RATES.
 * @returns {{ lowUsdPerMillion: number, highUsdPerMillion: number, opsPerSecondPerCore: number }} estimated USD per one million operations, plus the single-core throughput ceiling.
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
export function estimateCost(operation, rates = {}) {
  const given = Object.fromEntries(Object.entries(rates).filter(([, value]) => value !== undefined))
  const { vCpuHourUsd, gbSecondUsd, minMemoryMb } = { ...DEFAULT_RATES, ...given }
  const cpuSeconds = operation.cpuMs / 1000
  const wallSeconds = operation.wallMs / 1000
  const reservedGb = Math.max(minMemoryMb, (operation.heapBytes ?? 0) / (1024 * 1024)) / 1024
  return {
    lowUsdPerMillion: (cpuSeconds / 3600) * vCpuHourUsd * 1_000_000,
    highUsdPerMillion: wallSeconds * reservedGb * gbSecondUsd * 1_000_000,
    // A zero (or nonsensical negative) time is unbounded throughput, not a negative one.
    opsPerSecondPerCore: 1000 / Math.max(operation.wallMs, 0),
  }
}

/**
 * Formats a dollar amount compactly.
 *
 * @remarks
 * A value of one dollar or more shows two decimals, a value from one cent to one dollar shows three, and a
 * smaller value keeps two significant digits so amounts down to hundredths of a cent stay readable. A value
 * that is not finite gives `n/a`. A negative value is formatted as its size with a leading minus, for
 * example `-$0.500`.
 *
 * @param {number} usd - a dollar amount.
 * @returns {string} a compact dollar string that stays readable down to hundredths of a cent.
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
export function formatUsd(usd) {
  if (!Number.isFinite(usd)) return "n/a"
  const sign = usd < 0 ? "-" : ""
  const size = Math.abs(usd)
  if (size >= 1) return `${sign}$${size.toFixed(2)}`
  if (size >= 0.01) return `${sign}$${size.toFixed(3)}`
  return `${sign}$${size.toLocaleString("en-US", { maximumSignificantDigits: 2, maximumFractionDigits: 12 })}`
}
