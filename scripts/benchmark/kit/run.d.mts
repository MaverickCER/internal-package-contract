// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/* eslint-disable @typescript-eslint/no-explicit-any -- results are plain, user-shaped data; `runSuite` and `analyze` build them and `validateResults` is the real validator. */
/**
 * The version of the results file shape, currently 4.
 *
 * @remarks
 * {@link runSuite} writes it to `metadata.schemaVersion`. The same declaration appears in the benchmark
 * kit's public entry; see the kit's index for the full documentation.
 *
 * @example
 * ```ts
 * import { RESULTS_SCHEMA_VERSION } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(RESULTS_SCHEMA_VERSION) // 4
 * ```
 *
 * @see {@link runSuite}
 */
export const RESULTS_SCHEMA_VERSION: number
/**
 * Says which process produced a results file.
 *
 * @remarks
 * Without `CI` in the environment the answer is `npm run benchmark`. In CI it is
 * `ci: <workflow> (run <id>)` when `GITHUB_WORKFLOW` and `GITHUB_RUN_ID` are both set, and `ci` otherwise,
 * so a number traces back to the job that measured it. The function reads only the object it is given.
 * {@link runSuite} passes `process.env`.
 *
 * @param env - An environment, as `process.env`.
 * @returns The producer's label.
 * @example
 * ```ts
 * import { getGeneratedBy } from "./run.mjs"
 *
 * console.log(getGeneratedBy({})) // "npm run benchmark"
 * console.log(getGeneratedBy({ CI: "true", GITHUB_WORKFLOW: "ci", GITHUB_RUN_ID: "42" })) // "ci: ci (run 42)"
 * ```
 *
 * @see {@link runSuite}
 */
export function getGeneratedBy(env: Record<string, string | undefined>): string
/**
 * Says how closely a measured growth class agrees with the documented one.
 *
 * @remarks
 * The same function the benchmark kit's public entry exports: `matches` for the same class, `close` for
 * neighbours, `differs` for two or more apart, `unknown` when nothing was measured.
 *
 * @param measured - The measured class, or `null`.
 * @param expected - The documented class.
 * @returns The agreement.
 * @example
 * ```ts
 * import { judgeAgreement } from "./run.mjs"
 *
 * console.log(judgeAgreement("linear", "linearithmic")) // "close"
 * ```
 *
 * @see {@link analyze}
 */
export function judgeAgreement(
  measured: string | null,
  expected: string,
): "matches" | "close" | "differs" | "unknown"
/**
 * Runs a defined suite and returns the results object.
 *
 * @remarks
 * The same function the benchmark kit's public entry exports; its documentation there lists every option,
 * the defaults, and what the run reads and executes. It runs the suite's own code in this process and runs
 * `git` in the project root.
 *
 * @param suite - A suite returned by `defineSuite`.
 * @param options - Run controls: `quick`, `only`, `tiers`, `sampling`, `rates`, `root`, `bundleFiles`,
 *   `onProgress` and `now`.
 * @returns The complete results object.
 * @example
 * ```ts
 * import { runSuite } from "./run.mjs"
 *
 * declare const suite: object
 * const results = await runSuite(suite, { quick: true })
 * console.log(Object.keys(results)) // ["metadata", "results", "analysis"]
 * ```
 *
 * @see {@link analyze}
 */
export function runSuite(suite: object, options?: object): Promise<any>
/**
 * Derives the analyses from raw measurements.
 *
 * @remarks
 * The same function the benchmark kit's public entry exports. Pure: it reads only its input.
 *
 * @param input - The suite, its raw `results`, the tiers measured, and optional cost-rate overrides.
 * @returns `complexity`, `endToEnd`, `contribution`, `cost` and `coverage`.
 * @example
 * ```ts
 * import { analyze } from "./run.mjs"
 *
 * const analysis = analyze({
 *   suite: { workload: { unit: "record", typicalN: 20 }, functions: [] },
 *   results: {},
 *   tiers: [20, 40, 80, 160],
 * })
 * console.log(analysis.endToEnd.length) // 0
 * ```
 *
 * @see {@link runSuite}
 */
export function analyze(input: {
  suite: object
  results: object
  tiers: readonly number[]
  rates?: object
}): any
