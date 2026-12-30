// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The durable record of a contract run, shared by `bin/contract.mjs` and `scripts/run-contract.mjs`.
//
// A run produces repo-contract's `Evidence` (what each check executed) and `Verdict` (what the policy
// concluded). Printing them and throwing them away leaves nothing a reviewer, a dashboard or a later run can
// read, so this module writes:
//
//   reports/contract/evidence.json   the evidence of every phase, merged into one version-1 document
//   reports/contract/report.json     the verdict plus per-check class, timing and run totals
//   reports/contract/summary.md      the same as Markdown; contract-run.mjs appends it to $GITHUB_STEP_SUMMARY
//
// `scripts/contract-formats.mjs` writes the report.sarif and junit.xml renderings beside them.
//
// `warn` is overloaded: "a real but non-blocking finding" and "this could not be evaluated here" read the same.
// Each result is therefore also given a class (see `classifyResult`), read from how its rationale starts. A run
// that is yellow only because of unexplained "not evaluated" results is not the same as a green one; under
// `--strict` it fails. A failing check a package has not promoted (adoption mode) is counted but does not fail
// the run.

import { mkdirSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "./write-file-atomic.mjs"

/** Starts a rationale whose check could not run here and that an exception record has accepted. */
export const NOT_EVALUATED_ACCEPTED = "Not evaluated (accepted by"
/** Starts a rationale whose check could not run here and that no exception record covers. */
export const NOT_EVALUATED_UNEXCEPTED = "Not evaluated (no exception recorded"
/** Starts a rationale whose check looked, but an outside service did not answer (checks/unverified.ts). */
export const NOT_VERIFIED = "Not verified ("

/**
 * @typedef {"pass" | "warn" | "unverified" | "not-evaluated" | "unexcepted" | "fail" | "skipped"} ResultClass
 * @typedef {{ outcome: string, rationale: string }} PolicyResultLike
 */

/**
 * The class of one check's result.
 * - `pass` / `fail`: as the policy said.
 * - `warn`: a real finding that does not block.
 * - `unverified`: the check looked, but an outside service did not answer. It never fails the run; in a release run
 *   the check fails instead (checks/unverified.ts).
 * - `not-evaluated`: the check could not run here, and a recorded exception accepts that.
 * - `unexcepted`: the check could not run here and nothing records why that is acceptable.
 * @param {PolicyResultLike} result
 * @returns {ResultClass}
 */
export function classifyResult(result) {
  if (result.outcome === "pass") return "pass"
  if (result.outcome === "fail") return "fail"
  if (result.rationale.startsWith(NOT_EVALUATED_ACCEPTED)) return "not-evaluated"
  if (result.rationale.startsWith(NOT_EVALUATED_UNEXCEPTED)) return "unexcepted"
  if (result.rationale.startsWith(NOT_VERIFIED)) return "unverified"
  return "warn"
}

/**
 * Merges the evidence documents of the contract's phases into one.
 * @param {readonly { startedAt: string, completedAt: string, checks: Record<string, unknown> }[]} documents
 */
export function mergeEvidence(documents) {
  const started = documents.map((d) => d.startedAt).sort()
  const completed = documents.map((d) => d.completedAt).sort()
  const startedAt = started[0] ?? new Date(0).toISOString()
  const completedAt = completed[completed.length - 1] ?? startedAt
  return {
    version: 1,
    startedAt,
    completedAt,
    durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(startedAt)),
    checks: Object.assign({}, ...documents.map((d) => d.checks)),
  }
}

/**
 * Builds the report document.
 * @param {object} input
 * @param {Record<string, PolicyResultLike>} input.results - every check's verdict, in run order.
 * @param {Record<string, { durationMs: number }>} input.evidenceChecks - every check's evidence.
 * @param {readonly string[]} input.skipped - checks that were deliberately not run.
 * @param {boolean} input.strict - whether an unexcepted "not evaluated" result fails the run.
 * @param {string} input.generatedAt
 * @param {readonly string[]} [input.advisory] - failing checks that do not decide the exit code (adoption mode).
 * @param {readonly { id: string, why: string, enable: string }[]} [input.omitted] - checks the selection left out, with why and what runs them.
 * @param {readonly string[]} [input.unpromoted] - checks that cannot decide the exit code at all while the
 * package is adopting; strict still applies to every other check. Absent when the package is not adopting.
 */
export function buildReport({
  results,
  evidenceChecks,
  skipped,
  strict,
  generatedAt,
  advisory = [],
  omitted = [],
  unpromoted,
}) {
  const checks = [
    ...Object.entries(results).map(([id, result]) => ({
      id,
      outcome: result.outcome,
      class: classifyResult(result),
      rationale: result.rationale,
      durationMs: evidenceChecks[id]?.durationMs ?? 0,
    })),
    ...skipped.map((id) => ({
      id,
      outcome: "skipped",
      class: "skipped",
      rationale:
        "Not run: it spends scarce quota, so it runs only after every other check passes. Fix the failing checks, then run the contract again.",
      durationMs: 0,
    })),
  ]
  /** @type {Record<ResultClass, number>} */
  const counts = {
    pass: 0,
    warn: 0,
    unverified: 0,
    "not-evaluated": 0,
    unexcepted: 0,
    fail: 0,
    skipped: 0,
  }
  for (const check of checks) counts[check.class] += 1
  // A failure of an advisory check (one a package that is adopting has not promoted) is reported
  // but does not decide the exit code. Strict mode stays on during adoption. A promoted check that
  // could not run and has no exception fails the run, as it will once the package is no longer
  // adopting.
  const unexceptedEnforced = checks.filter(
    (check) =>
      check.class === "unexcepted" && !(unpromoted !== undefined && unpromoted.includes(check.id)),
  ).length
  const failed = counts.fail > advisory.length || (strict && unexceptedEnforced > 0)
  return {
    version: 1,
    generatedAt,
    strict,
    passed: !failed,
    counts,
    ...(advisory.length > 0 ? { advisory } : {}),
    ...(omitted.length > 0 ? { omitted } : {}),
    totalDurationMs: checks.reduce((sum, c) => sum + c.durationMs, 0),
    checks,
  }
}

const LABEL = {
  fail: "FAIL",
  unexcepted: "NOT EVALUATED, NO EXCEPTION",
  warn: "WARN",
  unverified: "NOT VERIFIED",
  "not-evaluated": "NOT EVALUATED (accepted)",
  skipped: "SKIPPED",
  pass: "PASS",
}

/**
 * The most of one result's reason the Markdown summary carries, since the step summary GitHub shows is bounded. A
 * longer reason is cut there with a line saying so; the full text is in report.json and the check's log.
 */
const MAX_DETAIL = 2000

/** @param {number} ms */
function getSeconds(ms) {
  return `${(ms / 1000).toFixed(1)}s`
}

/** @param {string} text */
function getFirstLine(text) {
  // Always matches: the pattern accepts the empty string.
  return /[^\n]*/.exec(text)[0]
}

/**
 * Renders the report as Markdown. Totals come first. Then everything that needs attention, most
 * urgent first, with each result's reason. Then the slowest checks (the contract's own cost).
 * @param {ReturnType<typeof buildReport> & { exceptions?: import("./exceptions-inventory.mjs").Inventory }} report
 * @param {{ title?: string }} [options]
 */
export function renderMarkdown(report, options = {}) {
  const { counts } = report
  const lines = [
    `## ${options.title ?? "Contract"}: ${report.passed ? "passed" : "FAILED"}${report.strict ? " (strict)" : ""}`,
    ...(report.advisory
      ? [
          "",
          `${String(report.advisory.length)} failing check(s) are advisory, because the package is adopting the standard: ${report.advisory.join(", ")}. They do not fail the run.`,
        ]
      : []),
    "",
    "| Class | Count |",
    "| --- | ---: |",
    ...["fail", "unexcepted", "warn", "unverified", "not-evaluated", "skipped", "pass"].map(
      (c) => `| ${LABEL[c]} | ${String(counts[c])} |`,
    ),
    "",
  ]
  for (const klass of ["fail", "unexcepted", "warn", "unverified", "not-evaluated", "skipped"]) {
    const group = report.checks.filter((c) => c.class === klass)
    if (group.length === 0) continue
    lines.push(`### ${LABEL[klass]}`, "")
    for (const check of group) {
      if (klass === "fail" || klass === "unexcepted") {
        // What a reader needs to act without re-running anything: the whole reason, bounded.
        lines.push(
          `#### ${check.id}${report.advisory?.includes(check.id) ? " (advisory)" : ""}`,
          "",
          "```text",
          check.rationale.slice(0, MAX_DETAIL),
          "```",
          ...(check.rationale.length > MAX_DETAIL
            ? [
                "",
                `The reason is ${String(check.rationale.length)} characters; this summary shows the first ${String(MAX_DETAIL)}. Read the whole of it in reports/contract/report.json or in the ${check.id} log.`,
              ]
            : []),
          "",
        )
      } else {
        lines.push(`- **${check.id}**: ${getFirstLine(check.rationale)}`)
      }
    }
    lines.push("")
  }
  if (report.omitted !== undefined) {
    lines.push(
      "### Not run",
      "",
      ...report.omitted.map((item) => `- **${item.id}**: ${item.why}. ${item.enable}`),
      "",
    )
  }
  const inventory = report.exceptions
  if (inventory && inventory.total > 0) {
    lines.push(
      "### Exceptions in force",
      "",
      `${String(inventory.total)} record(s): ${String(inventory.legacy)} legacy version 1, ${String(inventory.expired)} expired, ${String(inventory.incomplete)} incomplete.`,
      "",
      "| Registry | Records | Legacy | Expired | Incomplete |",
      "| --- | ---: | ---: | ---: | ---: |",
      ...inventory.registries.map(
        (r) =>
          `| ${r.name} | ${String(r.total)} | ${String(r.legacy)} | ${String(r.expired)} | ${String(r.incomplete)} |`,
      ),
      "",
    )
  }
  const slowest = [...report.checks].sort((a, b) => b.durationMs - a.durationMs).slice(0, 5)
  if (slowest.some((c) => c.durationMs > 0)) {
    lines.push("### Slowest checks", "", "| Check | Time |", "| --- | ---: |")
    for (const check of slowest) lines.push(`| ${check.id} | ${getSeconds(check.durationMs)} |`)
    lines.push("", `Total check time: ${getSeconds(report.totalDurationMs)}.`, "")
  }
  return lines.join("\n")
}

/**
 * Writes the three report files and returns the Markdown.
 * @param {string} dir - absolute directory, created if missing.
 * @param {{ evidence: unknown, report: ReturnType<typeof buildReport>, markdown: string }} documents
 */
export function writeReportFiles(dir, { evidence, report, markdown }) {
  mkdirSync(dir, { recursive: true })
  writeFileAtomic(path.join(dir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`)
  writeFileAtomic(path.join(dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
  writeFileAtomic(path.join(dir, "summary.md"), `${markdown}\n`)
}
