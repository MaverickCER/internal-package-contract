// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The run loop `bin/contract.mjs` (a consumer's contract) and `scripts/run-contract.mjs` (this repository's own
// self-contract) share. It selects the checks, decides the scope, runs the two phases of `planPhases`, prints
// the verdict, writes the report (`scripts/contract-report.mjs`) and sets the exit code.
//
// What decides the exit code: a failing check the package has promoted (every check, outside adoption mode),
// and under `--strict` a "not evaluated" result with no record in `.repo-contract/exceptions/environment.json`.
// `--strict` is the default when `CI` or `GITHUB_ACTIONS` is set; `--no-strict` turns it off. The scope
// (`--scope`, `--base`) is written to `reports/contract/scope.json` before any check runs, and the Tests
// command is narrowed to the affected test files.
//
// A log per check goes to repo-contract's log directory as each finishes; a failure is printed at once. The
// engine's working files (`.stryker-tmp`, `coverage/` and `reports/*`, when the run created them) are removed
// afterwards; `reports/contract` stays.

import { appendFileSync, existsSync, readdirSync, rmSync } from "node:fs"
import path from "node:path"
import { describeScope, resolveRunScope, wrapWithScope, writeScope } from "./affected-scope.mjs"
import { getChangedFiles, selectChanged } from "./changed.mjs"
import { selectChecks } from "./contract-args.mjs"
import { acquireRunLock, lockWaitMinutes } from "./run-lock.mjs"
import { getPainter } from "./contract-color.mjs"
import { getOmittedChecks, renderOmitted } from "./contract-skips.mjs"
import { parseFormat, parseRunOptions } from "./contract-options.mjs"
import { renderFormat, writeFormatFiles } from "./contract-formats.mjs"
import {
  onEvidenceSaveToRepoContractLogs,
  onVerdictPrependRepoContractLogs,
  REPO_CONTRACT_LOG_DIRECTORY as LOG_DIRECTORY,
  repoContractLogs,
} from "repo-contract/helpers"
import { getAdvisoryFailures, readAdoption, getUnpromotedChecks } from "./adoption/mode.mjs"
import { prepare as prepareRun } from "./contract-prepare.mjs"
import { planPhases } from "./contract-phases.mjs"
import { collectInventory, renderInventory } from "./exceptions-inventory.mjs"
import { getRedactorFor } from "./redact.mjs"
import { buildReport, mergeEvidence, renderMarkdown, writeReportFiles } from "./contract-report.mjs"

/** Where the durable report is written, relative to the repository root. It survives the cleanup below. */
export const REPORT_DIR = "reports/contract"

/** @param {NodeJS.ProcessEnv} env */
export function getIsCi(env) {
  const ci = env["CI"]
  return (Boolean(ci) && ci !== "false" && ci !== "0") || env["GITHUB_ACTIONS"] === "true"
}

/**
 * Whether an unexcepted "not evaluated" result fails the run: always under `--strict`, by default
 * in CI (the gate), never under `--no-strict`. Both flags together are refused as a usage error.
 * @param {readonly string[]} argv
 * @param {NodeJS.ProcessEnv} env
 */
export function getIsStrict(argv, env) {
  if (argv.includes("--no-strict") && argv.includes("--strict")) {
    throw Object.assign(
      new Error("--strict and --no-strict contradict each other. Give one of them."),
      { usage: true },
    )
  }
  if (argv.includes("--no-strict")) return false
  return argv.includes("--strict") || getIsCi(env)
}

/**
 * Removes what a run generated so it does not trip the NEXT run's Lint/Format/DeadCode or the
 * consumer's own `prettier --check .`: Stryker's sandbox unless it was in use before the run, since a
 * mutation run started on its own may still be working in it; `coverage/` and the tool reports in
 * `reports/` only if the repository had none before the run. `reports/contract` is the one thing
 * that stays: it is the contract's own record, and `reports/` is git-ignored.
 * @param {string} cwd
 * @param {{ coverage: boolean, reports: boolean, sandbox?: boolean }} created - what did not exist before the run;
 *   `sandbox` is true when left out.
 */
export function cleanUp(cwd, created) {
  if (created.sandbox !== false) {
    rmSync(path.join(cwd, ".stryker-tmp"), { recursive: true, force: true })
  }
  if (created.coverage) rmSync(path.join(cwd, "coverage"), { recursive: true, force: true })
  const reports = path.join(cwd, "reports")
  if (created.reports && existsSync(reports)) {
    for (const entry of readdirSync(reports)) {
      if (entry !== "contract") rmSync(path.join(reports, entry), { recursive: true })
    }
  }
}

/**
 * @param {string} cwd
 * @returns {boolean} whether Stryker's sandbox is absent or empty, so no mutation run is working in it. One that
 *   cannot be read counts as in use, and is left alone.
 */
function getIsSandboxFree(cwd) {
  // Read without looking first: a mutation run that is ending can remove the folder in between.
  try {
    return readdirSync(path.join(cwd, ".stryker-tmp")).length === 0
  } catch (error) {
    return error.code === "ENOENT"
  }
}

/** Where output goes when it is not wanted. */
const NOWHERE = {
  write() {
    // Discarded on purpose.
  },
}

/**
 * @param {{ status: string, exitCode: number | null }} evidence - how a check's process ended.
 * @returns {string} what to add to its progress line: nothing when it ended normally with code 0, else why the verdict will probably fail.
 */
export function processTrouble(evidence) {
  if (evidence.status !== "completed") return ` (${evidence.status})`
  return evidence.exitCode === 0 ? "" : ` (exit code ${String(evidence.exitCode)})`
}

/**
 * The text after a result's label on the console. Most rationales already start with `<id>: `, so the id is
 * printed only when the rationale lacks it. The rationale itself, in report.json and the logs, is unchanged.
 * @param {string} id - the check id.
 * @param {string} rationale - the check's rationale.
 * @returns {string} `<id>: <rationale>`, with the id once.
 */
export function getResultText(id, rationale) {
  return rationale.startsWith(`${id}: `) ? rationale : `${id}: ${rationale}`
}

/**
 * Runs the selected checks, prints the verdict, writes the report, sets the exit code.
 * @param {object} input
 * @param {(config: unknown, options?: { checks: readonly string[] }) => Promise<{ evidence: any, verdict: any }>} input.runRepoContract
 * @param {{ checks: Record<string, unknown> }} input.config
 * @param {string} input.cwd - the repository root; the report and cleanup are relative to it.
 * @param {string} input.title - the heading printed above the results.
 * @param {readonly string[]} [input.argv]
 * @param {NodeJS.ProcessEnv} [input.env]
 * @param {{ write(text: string): unknown, isTTY?: boolean }} [input.out] - where the results go; `isTTY` decides colour.
 * @param {NodeJS.WritableStream} [input.err] - where notes about the environment (not the verdict) go.
 * @param {(input: { cwd: string, out: NodeJS.WritableStream }) => void} [input.prepare] - builds what the checks expect on disk; a test seam.
 * @param {(cwd: string) => string[] | undefined} [input.changed] - the files that changed, for `--changed`; a test seam.
 * @param {typeof resolveRunScope} [input.scope] - decides what the run covers (`--scope`); a test seam.
 * @param {typeof acquireRunLock} [input.lock] - takes the checkout's one-run-at-a-time lock; a test seam.
 * @returns {Promise<{ passed: boolean }>}
 */
export async function runContract({
  runRepoContract,
  config,
  cwd,
  title,
  argv = process.argv,
  env = process.env,
  out = process.stdout,
  err = process.stderr,
  prepare = prepareRun,
  changed = getChangedFiles,
  scope = resolveRunScope,
  lock = acquireRunLock,
}) {
  const options = parseRunOptions(argv, env, cwd)
  const format = parseFormat(argv)
  // `--json` and `--format` print one document on stdout and nothing else, so everything meant for a person goes nowhere.
  const human = format === undefined ? out : NOWHERE
  const paint = getPainter(env, out)
  const available = Object.keys(config.checks)
  // A mistyped check name, or a --changed filter that leaves nothing, is reported before anything is built.
  let checkIds = selectChecks(argv, available)
  let changedReason
  if (options.changed) {
    const files = changed(cwd)
    if (files === undefined) {
      human.write("[contract] --changed: git could not say what changed, so every check runs.\n")
    } else {
      const picked = selectChanged(files, available)
      changedReason = picked.reason
      if (picked.ids !== undefined) {
        const ids = picked.ids
        const named = checkIds
        checkIds = named === undefined ? ids : named.filter((id) => ids.includes(id))
        // A run that checks nothing never passes, so a filter that leaves nothing is refused like any empty selection.
        if (checkIds.length === 0) {
          throw Object.assign(
            new Error(
              `--changed leaves none of ${(named ?? available).join(", ")} to run: ${picked.reason}, and none of them is affected. Run without --changed to run them anyway.`,
            ),
            { usage: true },
          )
        }
      }
      human.write(
        `[contract] --changed: ${picked.reason}; running ${String((checkIds ?? available).length)} of ${String(available.length)} checks.\n`,
      )
    }
  }
  // One run at a time per checkout. A second run waits here, after its arguments were checked, so a mistake in them
  // is reported at once rather than after the wait.
  const release = await lock(cwd, {
    waitMinutes: lockWaitMinutes(argv, env),
    say: (line) => err.write(line),
  })
  try {
    prepare({ cwd, out: human })
    const strict = getIsStrict(argv, env)
    const created = {
      coverage: !existsSync(path.join(cwd, "coverage")),
      reports: !existsSync(path.join(cwd, "reports")),
      sandbox: getIsSandboxFree(cwd),
    }
    // What the run covers: everything unless asked for less. The checks that can use it read it from disk.
    const runScope = await scope({ argv, env, cwd })
    writeScope(cwd, runScope)
    human.write(`[contract] ${describeScope(runScope)}\n`)
    const scoped = wrapWithScope(config, runScope)

    // A log is written the moment a check's evidence exists, and rewritten to lead with the verdict once it is
    // known. A disk problem is reported once and never stops the run.
    const logOptions = {
      cwd,
      mode: options.logs,
      onProblem: (message) => human.write(`[contract] ${message}\n`),
    }
    // Every log, report, summary and console line below is written from redacted values (scripts/redact.mjs).
    const redacted = getRedactorFor(env)
    const saveEvidence = onEvidenceSaveToRepoContractLogs(logOptions)
    const prependVerdict = onVerdictPrependRepoContractLogs(logOptions)
    const logs = repoContractLogs(logOptions)
    const total = (checkIds ?? available).length
    let finished = 0
    const progress = {
      onEvidence: (id, raw) => {
        const evidence = redacted(raw)
        saveEvidence(id, evidence)
        finished += 1
        human.write(
          `[contract] ${id} finished in ${(evidence.durationMs / 1000).toFixed(1)}s (${String(finished)} of ${String(total)})${processTrouble(evidence)}\n`,
        )
      },
      // The verdict goes to the top of the check's log the moment the policy returns it. A failure is
      // also printed on the console at once, ahead of the full report. The report's own
      // classification (advisory, not evaluated) rewrites the label once it is known.
      onVerdict: (id, raw) => {
        const result = redacted(raw)
        prependVerdict(id, result)
        if (result.outcome === "fail") {
          human.write(
            `[contract] ${paint("fail", "FAIL")} ${getResultText(id, result.rationale.split("\n")[0])}\n`,
          )
        }
      },
    }

    // Phase 1 is every check but SecuritySocket; the Socket scan (which spends API quota) runs second,
    // and only if phase 1 passed: see scripts/contract-phases.mjs.
    const { first, deferred } = planPhases(available, checkIds)
    const results = {}
    const documents = []
    let passed
    let skippedDeferred = false
    try {
      const phaseOne = await runRepoContract(scoped, {
        ...(deferred || checkIds ? { checks: first } : {}),
        ...progress,
      })
      documents.push(redacted(phaseOne.evidence))
      Object.assign(results, redacted(phaseOne.verdict.checks))
      passed = phaseOne.verdict.passed
      if (deferred !== undefined) {
        if (passed) {
          const phaseTwo = await runRepoContract(scoped, { checks: [deferred], ...progress })
          documents.push(redacted(phaseTwo.evidence))
          Object.assign(results, redacted(phaseTwo.verdict.checks))
          passed = phaseTwo.verdict.passed
        } else {
          skippedDeferred = true
        }
      }
    } finally {
      cleanUp(cwd, created)
    }

    const evidence = mergeEvidence(documents)
    if (finished === 0 && Object.keys(evidence.checks).length > 0) {
      err.write(
        "[contract] The installed repo-contract does not report checks as they finish (it needs 0.11.0 or later), so progress and logs appear only now. Upgrade it for live results.\n",
      )
    }
    // A package that is adopting the standard sees every error in full, but only the checks it has promoted can
    // fail the run.
    const adoption = readAdoption(cwd)
    const advisory = getAdvisoryFailures(results, adoption)
    const omitted = getOmittedChecks({ argv, available, selected: checkIds, changedReason })
    const exceptions = collectInventory(cwd)
    const judged = buildReport({
      results,
      advisory,
      unpromoted: getUnpromotedChecks(results, adoption),
      evidenceChecks: evidence.checks,
      skipped: skippedDeferred ? [deferred] : [],
      omitted,
      strict,
      generatedAt: new Date().toISOString(),
    })
    const report = { ...judged, exceptions }
    const labelOf = (check) =>
      check.class === "unexcepted"
        ? "NOT-EVALUATED"
        : check.class === "unverified"
          ? "NOT-VERIFIED"
          : advisory.includes(check.id)
            ? "FAIL (advisory)"
            : check.outcome.toUpperCase()
    // An engine that reports nothing as it goes still gets its logs, from what it returned.
    for (const check of report.checks) {
      const raw = evidence.checks[check.id]
      if (raw === undefined) continue
      // Stryker disable next-line ConditionalExpression: equivalent -- saving the evidence again before the verdict is rewritten ends in the same file.
      if (!logs.has(check.id)) logs.saveEvidence(check.id, raw)
      logs.prependVerdict(check.id, labelOf(check), check.rationale, check.outcome === "pass")
    }
    await logs.flush()
    const markdown = renderMarkdown(report, { title })
    const reportDir = path.join(cwd, REPORT_DIR)
    writeReportFiles(reportDir, { evidence, report, markdown })
    writeFormatFiles(reportDir, report, { title })
    if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `${markdown}\n`)

    process.exitCode = report.passed ? 0 : 1
    if (format !== undefined) {
      out.write(renderFormat(format, report, { title }))
      return { passed: report.passed }
    }

    out.write(`\n${title}${checkIds ? ` (${checkIds.join(", ")})` : ""}\n\n`)
    for (const check of report.checks) {
      const label = labelOf(check)
      // A result no one could check is shown like a skipped one: nothing in the package is wrong.
      const kind =
        check.class === "pass"
          ? "pass"
          : check.class === "skipped" || check.class === "unverified"
            ? "skipped"
            : "fail"
      out.write(`[${paint(kind, label)}] ${getResultText(check.id, check.rationale)}\n`)
    }
    out.write(renderOmitted(omitted))
    const { counts } = report
    out.write(
      `\n${String(counts.pass)} pass, ${String(counts.warn)} warn, ${String(counts.unverified)} not verified, ${String(counts["not-evaluated"])} not evaluated (accepted), ${String(counts.unexcepted)} not evaluated (no exception recorded), ${String(counts.fail)} fail, ${String(counts.skipped)} skipped.\n`,
    )
    if (advisory.length > 0) {
      out.write(
        `Adoption mode: ${String(advisory.length)} failing check(s) are advisory and do not fail the run (${advisory.join(", ")}). Fix one, then \`internal-package-contract promote <Check>\`.\n`,
      )
    }
    if (counts.unexcepted > 0 && !strict) {
      out.write(
        "Results with no recorded exception fail the CI gate (--strict); record each in .repo-contract/exceptions/environment.json.\n",
      )
    }
    if (exceptions.total > 0) out.write(`\n${renderInventory(exceptions)}`)
    out.write(`Report: ${path.join(REPORT_DIR, "report.json")}\n`)
    if (logs.count() > 0)
      out.write(
        `Logs: ${LOG_DIRECTORY.split(path.sep).join("/")}/<Check>.log (${options.logs === "all" ? "every check" : "checks that did not pass"})\n`,
      )
    out.write(`\n${paint(report.passed ? "pass" : "fail", report.passed ? "PASS" : "FAIL")}\n`)
    return { passed: report.passed }
  } finally {
    release()
  }
}
