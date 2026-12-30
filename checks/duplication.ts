// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Duplication`: copied code stays within a share of `src/`, as jscpd measures it.
 *
 * Reads: `src/`, which IPC's own self-contract retargets at `checks/`, `scripts/` and `bin/`,
 * through jscpd. Its JSON report lands in `reports/jscpd/jscpd-report.json`. Only the code that
 * ships is measured: Markdown, tests and stories kept beside the code ({@link DUPLICATION_IGNORE})
 * are left out, since a test that repeats another test's setup is not copied product code.
 *
 * Fails when the duplicated percentage exceeds {@link DUPLICATION_MAX_PERCENTAGE} (0.75). Fails
 * when jscpd wrote no report or no total, and when it read 0 files. Never warns. A pass still lists every block found. The
 * budget is a share, not zero: a small, tested helper is sometimes cheaper copied than shared
 * across a bundling boundary.
 *
 * Exceptions: none in a registry. A deliberate copy is wrapped in `// jscpd:ignore-start` and `//
 * jscpd:ignore-end`, which jscpd honours and `Suppressions` reads back.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { describeAbnormalTermination } from "./shared.js"

/** Maximum share of `src/` that may be duplicated code. */
export const DUPLICATION_MAX_PERCENTAGE = 0.75

/** The files under `src/` that are not shipped code, as jscpd's comma-separated ignore globs. */
export const DUPLICATION_IGNORE = [
  "**/*.md",
  "**/*.test.*",
  "**/*.spec.*",
  "**/*.stories.*",
  "**/__tests__/**",
  "**/__mocks__/**",
]

interface JscpdDuplicate {
  readonly lines: number
  readonly tokens: number
  readonly firstFile: { readonly name: string; readonly start: number }
  readonly secondFile: { readonly name: string; readonly start: number }
}
interface JscpdReport {
  readonly duplicates?: readonly JscpdDuplicate[]
  readonly statistics?: {
    readonly total?: {
      readonly percentage?: number
      readonly lines?: number
      readonly sources?: number
    }
  }
}

export const DUPLICATION_CHECK: CheckDefinitionConfig = {
  run: [
    "jscpd",
    "src",
    "--ignore",
    DUPLICATION_IGNORE.join(","),
    "--reporters",
    "json",
    "--output",
    "reports/jscpd",
    "--silent",
  ],
  policy: async ({ result }): Promise<PolicyResult> => {
    const terminated = describeAbnormalTermination(result, "jscpd")
    if (terminated) return { outcome: "fail", rationale: terminated }

    let report: JscpdReport
    try {
      // Stryker disable StringLiteral: an equivalent mutant -- `readFile(path, "")` returns a
      // Buffer instead of a string. `JSON.parse` coerces it with its default (utf8) `toString()`,
      // which yields the same text `"utf8"` would have decoded. Hand-verified: forcing this to
      // `""` leaves every test in duplication.test.ts passing.
      const raw = await readFile(
        path.join(process.cwd(), "reports/jscpd/jscpd-report.json"),
        "utf8",
      )
      // Stryker restore StringLiteral
      report = JSON.parse(raw) as JscpdReport
    } catch {
      return {
        outcome: "fail",
        rationale:
          "Duplication: jscpd did not produce its JSON report. Run `npx jscpd src` by hand and fix what it prints.",
      }
    }

    const { percentage: pct, sources } = report.statistics?.total ?? {}
    const duplicates = Array.isArray(report.duplicates) ? report.duplicates : []
    // Stryker disable next-line ConditionalExpression: an equivalent mutant -- forcing
    // `typeof pct !== "number"` to `false` leaves just `!Number.isFinite(pct)`, which is already
    // logically equivalent to the full expression: `Number.isFinite` (unlike the global
    // `isFinite`) never coerces, so for any non-number `pct` it already returns `false`;
    // `typeof pct !== "number"` never adds a case `!Number.isFinite(pct)` didn't already cover.
    // Hand-verified: forcing this to `false` leaves every test in duplication.test.ts passing
    // unchanged.
    if (typeof pct !== "number" || !Number.isFinite(pct)) {
      return {
        outcome: "fail",
        rationale:
          "Duplication: jscpd produced no total percentage. Run `npx jscpd src` by hand and fix what it prints.",
      }
    }

    if (sources === 0) {
      return {
        outcome: "fail",
        rationale:
          "Duplication: jscpd read 0 files, so no duplication was measured. Put the package's code under the path this check reads (src/ by default), then run the check again.",
      }
    }

    if (pct <= DUPLICATION_MAX_PERCENTAGE) {
      // Stryker disable ConditionalExpression,EqualityOperator: an equivalent mutant -- forcing
      // this to always build the list changes nothing. With `duplicates` empty, the list is
      // `""` (`["", ...[].map(...)].join("\n")`), the same as the `: ""` fallback. With
      // `duplicates` non-empty, the real condition already builds the list. Hand-verified:
      // forcing this to `true` leaves every test in duplication.test.ts passing.
      const detail =
        duplicates.length > 0
          ? [
              "",
              ...duplicates.map(
                (d) =>
                  `- ${d.firstFile.name}:${String(d.firstFile.start)} <-> ${d.secondFile.name}:${String(d.secondFile.start)} (${String(d.lines)} lines)`,
              ),
            ].join("\n")
          : ""
      // Stryker restore ConditionalExpression,EqualityOperator
      return {
        outcome: "pass",
        rationale: `Duplication: ${pct.toFixed(2)}% of src/ within the ${String(DUPLICATION_MAX_PERCENTAGE)}% budget (${String(duplicates.length)} block(s)).${detail}`,
      }
    }

    return {
      outcome: "fail",
      rationale: [
        `Duplication: ${pct.toFixed(2)}% of src/ exceeds the ${String(DUPLICATION_MAX_PERCENTAGE)}% budget (${String(duplicates.length)} block(s)):`,
        ...duplicates.map(
          (d) =>
            `- ${d.firstFile.name}:${String(d.firstFile.start)} <-> ${d.secondFile.name}:${String(d.secondFile.start)} (${String(d.lines)} lines)`,
        ),
        "",
        "Move each accidental copy into one shared function; wrap a deliberate, documented copy in `// jscpd:ignore-start` / `// jscpd:ignore-end`.",
      ].join("\n"),
    }
  },
}
