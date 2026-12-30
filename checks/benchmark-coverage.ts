// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `BenchmarkCoverage`: every public function with several inputs is benchmarked across all of them.
 *
 * Reads: the API the branch ships, which lists the public functions and their signatures. Each
 * target under `.repo-contract/api-contract/`, at any depth, comes from the `current.*` files
 * ApiContract writes on every run. A target with no `current.*` falls back to its committed
 * `baseline.*`. So it runs after `ApiContract`. Then each suite's own `suite.mjs`, which imports the
 * built package and says what each benchmark swept, varied, held fixed or left out, and why. Committed
 * results lag a suite edited since, so a suite's `results.json` (`analysis.coverage`) is read only
 * for a suite folder with no `suite.mjs`. Both through `scripts/check-benchmark-coverage.mjs` and
 * `scripts/benchmark/coverage/scan.mjs`. Nothing is measured.
 *
 * Fails on a function, or one of its inputs, that no benchmark accounts for. Fails on any `suite.mjs`
 * that cannot be loaded, such as one `defineSuite` refuses, with or without an API target; its results
 * never stand in for it. Fails when a suite read from its results has results that predate
 * `analysis.coverage`; `benchmark --render` rewrites them without measuring. Never warns. Otherwise
 * passes with no API target: there are no public functions to cover.
 *
 * Exceptions: none in a registry. A function is listed under the suite's `notBenchmarked` with the
 * reason.
 *
 * Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-benchmark-coverage.mjs")

interface CoverageReport {
  readonly ok: boolean
  readonly state: "no-api" | "no-coverage" | "checked"
  readonly suites: readonly string[]
  readonly functions: number
  readonly findings?: readonly { readonly kind?: string; readonly message: string }[]
  readonly stale?: readonly string[]
}

/** @returns the `BenchmarkCoverage` check. */
export function createBenchmarkCoverageCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<CoverageReport>(
        result,
        "check-benchmark-coverage",
        "BenchmarkCoverage:",
      )
      if (!envelope.ok) return envelope.result
      const { state, suites, functions, findings = [], stale = [] } = envelope.value
      // A suite.mjs that cannot be loaded is reported in every state: its committed results never stand in for it.
      const unloadable = findings.filter((finding) => finding.kind === "unloadable")
      if (state !== "checked" && unloadable.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `BenchmarkCoverage: ${String(unloadable.length)} benchmark suite(s) could not be loaded. Fix each so \`node --input-type=module -e 'await import("./benchmarks/<name>/suite.mjs")'\` loads it:`,
            ...unloadable.map((finding) => `- ${finding.message}`),
            ...stale.map(
              (suite) =>
                `- benchmarks/${suite}/results.json does not say what it covers: re-render it with \`benchmark --render\``,
            ),
          ].join("\n"),
        }
      }
      if (state === "no-api") {
        return {
          outcome: "pass",
          rationale:
            "BenchmarkCoverage: this package has no API under `.repo-contract/api-contract/`, so it has no public functions to cover.",
        }
      }
      if (state === "no-coverage") {
        return {
          outcome: "fail",
          rationale: [
            `BenchmarkCoverage: ${String(stale.length)} benchmark suite(s) have committed results that do not say what they cover. Re-render them with \`benchmark --render\` (no measuring) and commit the result:`,
            ...stale.map((suite) => `- benchmarks/${suite}/results.json`),
          ].join("\n"),
        }
      }
      if (findings.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `BenchmarkCoverage: ${String(findings.length)} gap(s) between the public functions that take several inputs and the benchmarks that cover them. Add a benchmark for each, or record why it is not covered:`,
            ...findings.map((finding) => `- ${finding.message}`),
          ].join("\n"),
        }
      }
      return {
        outcome: "pass",
        rationale: `BenchmarkCoverage: all ${String(functions)} public function(s) with several inputs are benchmarked, and every one of their inputs is accounted for (${String(suites.length)} suite(s)).`,
      }
    },
  }
}
