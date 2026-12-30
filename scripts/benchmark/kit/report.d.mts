// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Formats a duration in milliseconds compactly.
 *
 * @remarks
 * Microseconds under one millisecond, milliseconds under a second, seconds above; three significant digits.
 * Zero is `0` and a value that is not finite is `n/a`.
 *
 * @param ms - Milliseconds.
 * @returns The text.
 * @example
 * ```ts
 * import { formatMs } from "./report.mjs"
 *
 * console.log(formatMs(12.5)) // "12.5 ms"
 * ```
 *
 * @see {@link formatBytes}
 */
export function formatMs(ms: number): string
/**
 * Formats a byte count compactly.
 *
 * @remarks
 * Bytes under 1 KiB, KiB under 1 MiB, MiB above. A negative count keeps its sign, and a value that is not
 * finite is `n/a`.
 *
 * @param bytes - A byte count.
 * @returns The text.
 * @example
 * ```ts
 * import { formatBytes } from "./report.mjs"
 *
 * console.log(formatBytes(1536)) // "1.5 KiB"
 * ```
 *
 * @see {@link formatMs}
 */
export function formatBytes(bytes: number): string
/**
 * Shows a price bracket to the nearest power of ten, so no one quotes a precision the measurement does not
 * have.
 *
 * @remarks
 * Each end is rounded to the nearest power of ten (a value of zero or less shows as `$0`). When both ends
 * round to the same figure the text shows it once. The ends are sorted first, so their order does not
 * matter.
 *
 * @param a - One end of the bracket, in US dollars per million operations.
 * @param b - The other end.
 * @returns Text such as `~$0.1`, or `~$0.01 – $1` when the bracket spans orders of magnitude.
 * @example
 * ```ts
 * import { orderOfMagnitudeUsd } from "./report.mjs"
 *
 * console.log(orderOfMagnitudeUsd(0.08, 0.12)) // "~$0.1"
 * console.log(orderOfMagnitudeUsd(0.01, 1)) // "~$0.01 – $1"
 * ```
 */
export function orderOfMagnitudeUsd(a: number, b: number): string
/**
 * Renders a results object as the human-readable Markdown report.
 *
 * @remarks
 * The same function the benchmark kit's public entry exports; its documentation there describes the report.
 * It returns a string and writes no file.
 *
 * @param results - A results object from `runSuite`.
 * @param suite - The suite that produced it, for the documentation text.
 * @param options - `docsPath` is the folder, relative to the report, that holds `READING-BENCHMARKS.md`.
 * @returns The Markdown report.
 * @example
 * ```ts
 * import { renderReport } from "./report.mjs"
 *
 * declare const results: object
 * declare const suite: object
 * console.log(renderReport(results, suite, { docsPath: "docs" }).startsWith("# "))
 * ```
 *
 * @see {@link formatMs}
 */
export function renderReport(
  results: object,
  suite: object,
  options?: { docsPath?: string },
): string
