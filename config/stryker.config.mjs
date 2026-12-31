// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Baseline Stryker config for a publishable TypeScript package: the default the
 * `Mutation` check uses when a consumer has no `stryker.config.*` of its own.
 *
 * A consumer extends it:
 *
 *   import baseline from "@maverickcer/internal-package-contract/config/stryker"
 *   export default { ...baseline, mutate: [...baseline.mutate, "!src/legacy/**"] }
 *
 * No score threshold is set here; the `Mutation` check owns the policy
 * (checks/mutation.ts) and it isn't a numeric score gate at all: it's
 * zero-tolerance, requiring exactly 0 Survived/NoCoverage/Timeout mutants
 * (each waivable only via a documented exception record), so
 * `thresholds.break` is left undefined on purpose.
 *
 * @remarks
 * What the options set:
 *
 * - `testRunner: "vitest"`, `packageManager: "npm"`, `coverageAnalysis: "perTest"`.
 * - `reporters`: `json`, `clear-text` and `progress`.
 * - `mutate`: every `.ts` and `.tsx` file under `src/`, minus test and spec files, `.d.ts` files, and
 *   anything under `__tests__` or `__mocks__`.
 * - `ignoreStatic: true`: mutants in code that runs only at module load are skipped.
 * - `concurrency: 1`: one worker, for the reason given beside the option. A consumer whose suite is purely
 *   synchronous can raise it.
 * - `disableTypeChecks`: type checking is off for `.ts` and `.tsx` files under `src/` and `test/`.
 * - `tempDirName: ".stryker-tmp"` with `cleanTempDir: true`: the sandbox Stryker copies the project into is
 *   removed at the end of a run.
 *
 * The exported object is shared by reference, so a consumer copies it (spread) before changing anything.
 * Stryker runs the project's tests in a sandbox copy and reads the project's files; importing this module
 * does neither.
 * @example
 * ```js
 * // stryker.config.mjs
 * import baseline from "@maverickcer/internal-package-contract/config/stryker"
 *
 * export default { ...baseline, mutate: [...baseline.mutate, "!src/legacy/**"] }
 * ```
 * @see `checks/mutation.ts`, the `Mutation` check that uses this file as its fallback.
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  packageManager: "npm",
  testRunner: "vitest",
  reporters: ["json", "clear-text", "progress"],
  coverageAnalysis: "perTest",
  mutate: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.{test,spec}.{ts,tsx}",
    "!src/**/*.d.ts",
    "!src/**/__tests__/**",
    "!src/**/__mocks__/**",
  ],
  ignoreStatic: true,
  // One worker. With several, tests that spawn processes or hold timers contend for CPU: they then
  // exceed the test runner's own per-test timeout and fail, which reads as a killed mutant even when
  // the mutation changed nothing, while other mutants lose their attributed runs and survive. (This is
  // the test failing on its own timeout, not Stryker's `Timeout` status, which the Mutation check
  // rejects.) The set of survivors then differs from run to run (measured on a 6k-mutant package:
  // 143 non-killed at four workers, 209 at one, only 93 in common) and a full run was slower at four
  // workers than at one. A consumer whose suite is purely synchronous can raise it.
  concurrency: 1,
  disableTypeChecks: "{src,test}/**/*.{ts,tsx}",
  tempDirName: ".stryker-tmp",
  cleanTempDir: true,
}
