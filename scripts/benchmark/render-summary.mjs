#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Renders the pull-request benchmark comment from a previous and a current results.json per suite, and
// evaluates the gates (gates.mjs).
//
//   node render-summary.mjs --budgets <budgets.mjs> [--marker <marker>] [--exceptions <registry.json>] [--gate]
//     --example 'label|prev|cur|history[|release[|main-on-this-runner]]' [--example ...]
//
// Each `--example` is pipe-separated. Its fields are a label, the previous results.json (empty on a first
// run), and the current one (required). Next is the history file (empty to skip shift detection). Then, optionally,
// the last release's results and main measured on this runner. A missing or unreadable previous, release or
// history file counts as no prior data. `--exceptions` is the benchmark-complexity registry; without it every
// complexity gain is unaccepted.
//
// The comment leads with complexity shifts against the history (classify-complexity.mjs). Then comes the gate
// verdict with every finding by level, then one section per suite with each function's big-O and how it moved.
// A raw time from another run is not shown, because runs on different machines are not comparable. The comment
// is always written; only `--gate` turns a failed gate into exit 1. `--help` exits 0; no `--example` exits 1.

import path from "node:path"
import { pathToFileURL } from "node:url"
import { getIsDerivedGroup } from "./page-sections.mjs"
import { detectComplexityShift } from "./classify-complexity.mjs"
import { evaluateGates } from "./gates.mjs"
import { renderTrendTable, getTrendRows } from "./trend.mjs"
import {
  collectEntries,
  getLatestHistoryEntry,
  getResultsToMeasurements,
  tryReadJson,
} from "./lib/results.mjs"
import { getIsEntryPoint } from "../entry-point.mjs"

/**
 * @param {string[]} argv - the command-line arguments after the script name.
 * @returns {{ examples: string[], marker: string, budgetsPath?: string, exceptionsPath?: string, gate?: boolean, help?: boolean }}
 */
export function parseArgs(argv) {
  const args = { examples: [], marker: "<!-- benchmark-summary -->" }
  // An iterator, so a flag takes the next argument as its value without any index to advance.
  const items = argv[Symbol.iterator]()
  let arg
  // A flag with nothing after it is named in `missing`, not read as a value of `undefined`.
  const getValue = () => {
    const next = items.next()
    if (next.done === true) args.missing ??= arg
    return next.value
  }
  for (arg of items) {
    if (arg === "--budgets") args.budgetsPath = getValue()
    else if (arg === "--marker") args.marker = getValue()
    else if (arg === "--exceptions") args.exceptionsPath = getValue()
    else if (arg === "--example") args.examples.push(getValue())
    else if (arg === "--gate") args.gate = true
    else if (arg === "--help" || arg === "-h") args.help = true
  }
  return args
}

function parseExample(spec) {
  const [label, prevPath, curPath, historyPath, releasePath, sameMachinePath] = spec.split("|")
  if (!label || !curPath) {
    throw new Error(
      `--example must be "label|prevResultsPath|curResultsPath|historyPath[|releaseResultsPath[|mainOnThisRunnerResultsPath]]" (prev/history/release/main-on-this-runner may be empty); got: ${spec}. Pass it in that form.`,
    )
  }
  return {
    label,
    prevPath: prevPath || undefined,
    curPath,
    historyPath: historyPath || undefined,
    releasePath: releasePath || undefined,
    sameMachinePath: sameMachinePath || undefined,
  }
}

/** Every group whose inferred complexity class differs from the latest history entry's. */
function getComplexityShifts(label, current, historyPath) {
  const previousEntry = getLatestHistoryEntry(tryReadJson(historyPath))
  if (!previousEntry) return []

  return Object.entries(getResultsToMeasurements(current)).flatMap(([group, tiers]) => {
    // The overhead is a difference of two noisy medians, not a measurement: its shape is not a signal.
    if (getIsDerivedGroup(group)) return []
    const shift = detectComplexityShift(previousEntry.measurements?.[group], tiers)
    return shift.shifted ? [{ label, group, ...shift }] : []
  })
}

/** One example's section: anything that did not complete, then each function's big-O and how it moved. */
function renderExample(label, previous, current) {
  const lines = [`## ${label}`, ""]

  if (!current) {
    lines.push("_No current results found._", "")
    return lines.join("\n")
  }

  // `previous` is `{}` (truthy, no real metadata) on a first-ever run, never `null`: see CI's
  // `git show ... || echo '{}'` fallback. So the guard is on `previous?.metadata`, not on
  // `previous`. A first run then reports "no prior data", not a "previous run used sundefined"
  // mismatch warning.
  if (
    previous?.metadata &&
    previous.metadata.versions?.benchmarkSuiteVersion !==
      current.metadata?.versions?.benchmarkSuiteVersion
  ) {
    lines.push(
      `> ⚠️ **Suite version mismatch**: previous run used \`s${previous.metadata.versions?.benchmarkSuiteVersion}\`, ` +
        `current run used \`s${current.metadata?.versions?.benchmarkSuiteVersion}\`. Numbers below are not directly comparable.`,
      "",
    )
  }

  const notCompleted = collectEntries(current).filter((e) => e.entry.status !== "completed")
  if (notCompleted.length > 0) {
    lines.push("**Failed / skipped:**", "")
    for (const { name, tier, entry } of notCompleted) {
      lines.push(
        `- \`${name}.${tier}\`: ${entry.status}${entry.reason ? ` (${entry.reason})` : ""}${entry.error ? ` (${entry.error.name}: ${entry.error.message})` : ""}`,
      )
    }
    lines.push("")
  }

  lines.push(...renderTrendTable(getTrendRows(current, previous)), "")

  return lines.join("\n")
}

/** @returns {Promise<object | undefined>} the package's `GATES`, when it has a file that exports them. */
async function loadGates(budgetsPath) {
  if (!budgetsPath) return undefined
  return (await import(pathToFileURL(path.resolve(budgetsPath)).href)).GATES
}

/**
 * Renders the summary and evaluates the gates.
 * @param {{ examples: string[], budgetsPath?: string, exceptionsPath?: string, marker: string, now?: Date }} input
 * @returns {Promise<{ markdown: string, failures: object[] }>} the Markdown, and every gate that failed.
 */
export async function summarize({
  examples,
  budgetsPath,
  exceptionsPath,
  marker,
  now = new Date(),
}) {
  const gates = await loadGates(budgetsPath)
  // Stryker disable next-line ArrayDeclaration: equivalent -- a stray element has no suite or group, so it matches no gain.
  const records = tryReadJson(exceptionsPath)?.exceptions ?? []

  const perExample = examples.map((spec) => {
    const { label, prevPath, curPath, historyPath, releasePath, sameMachinePath } =
      parseExample(spec)
    const previous = tryReadJson(prevPath)
    const current = tryReadJson(curPath)
    const release = tryReadJson(releasePath)
    const sameMachineMain = tryReadJson(sameMachinePath)
    return {
      shifts: getComplexityShifts(label, current ?? {}, historyPath),
      section: renderExample(label, previous, current),
      // With no current results there is nothing to judge: every gate returns no findings.
      findings: evaluateGates({
        previous,
        release,
        sameMachineMain,
        current,
        gates,
        exceptions: { suite: path.basename(path.dirname(curPath)), records, now },
      }).map((finding) => ({
        ...finding,
        label,
      })),
    }
  })
  const allShifts = perExample.flatMap((example) => example.shifts)
  const sections = perExample.map((example) => example.section)
  const findings = perExample.flatMap((example) => example.findings)
  const failures = findings.filter((finding) => finding.level === "fail")
  const warnings = findings.filter((finding) => finding.level === "warn")
  const notes = findings.filter((finding) => finding.level === "note")

  const lines = [marker, "", "# Benchmark summary", ""]

  // Complexity shifts lead, ahead of the ordinary per-example tables and
  // their own tables. A shift in a group's inferred
  // algorithmic shape is a structurally different (and rarer, and more
  // serious) signal than "this run was somewhat slower". So it's surfaced
  // first regardless of which example it came from.
  if (allShifts.length > 0) {
    lines.push("## ⚠️ Complexity shifts", "")
    lines.push(
      "The inferred algorithmic complexity class of at least one benchmark group changed since the last recorded history entry. This is a stronger signal than an ordinary slowdown below: it means the shape of the cost curve changed, not just its slope.",
      "",
    )
    for (const shift of allShifts) {
      lines.push(
        `- 🔺 **${shift.label} / \`${shift.group}\`**: \`${shift.previousClass}\` → \`${shift.currentClass}\``,
      )
    }
    lines.push("")
  }

  lines.push(
    failures.length > 0
      ? `## ❌ ${String(failures.length)} gate${failures.length === 1 ? "" : "s"} failed`
      : warnings.length > 0
        ? `## ⚠️ Gates passed, ${String(warnings.length)} warning${warnings.length === 1 ? "" : "s"}`
        : "## ✅ Gates passed",
    "",
    "Three things can fail a benchmark run. Only they are properties of a single run or ratios measured within it, or a decision a human must make, so they depend far less on the machine than a raw time does. They are: a function whose measured growth class differs from its documented big-O; the package's overhead relative to its bare baseline growing past a threshold (beyond the 95% intervals of the two runs, against main measured on this runner, and against the committed results of main and the last release when they came from this CPU model); and a function whose growth class got worse than at the last release without a recorded exception. A function whose big-O could not be determined is a warning, because nothing is known to be wrong. A raw time is never compared between runs, because runs on different machines are not comparable.",
    "",
    ...failures.map((finding) => `- ❌ **${finding.label}**: ${finding.message}`),
    ...warnings.map((finding) => `- ⚠️ **${finding.label}**: ${finding.message}`),
    ...notes.map((finding) => `- ℹ️ **${finding.label}**: ${finding.message}`),
    ...(failures.length + warnings.length + notes.length > 0 ? [""] : []),
    ...sections,
  )

  return { markdown: lines.join("\n"), failures }
}

/**
 * @param {{ examples: string[], budgetsPath?: string, marker: string }} input
 * @returns {Promise<string>} just the Markdown.
 */
export async function renderSummary(input) {
  return (await summarize(input)).markdown
}

/**
 * Runs the command: renders the summary, writes it and, only under `--gate`, turns a failed gate into a failure.
 * @param {string[]} argv - the command-line arguments after the script name.
 * @param {{ log: (text: string) => void, error: (text: string) => void }} io - where output goes.
 * @returns {Promise<number>} the process exit code.
 */
export async function run(argv, io) {
  const args = parseArgs(argv)
  if (args.missing !== undefined) {
    io.error(`${args.missing} needs a value after it. Run with --help for the arguments it takes.`)
    return 1
  }
  if (args.help || args.examples.length === 0) {
    io.error(
      "Usage: node render-summary.mjs --budgets <budgets.mjs> [--marker <marker>] [--exceptions <registry.json>] [--gate] --example 'label|prev|cur|history[|release]' [--example ...]",
    )
    return args.help ? 0 : 1
  }

  const { markdown, failures } = await summarize(args)
  io.log(markdown + "\n")
  // The comment is always written; only an explicit --gate turns a failed gate into a failed run.
  return args.gate && failures.length > 0 ? 1 : 0
}

// The process entry point: hands argv to `run` (tested in-process) and turns its result into an exit
// code. Its test spawns the script, which coverage cannot attribute to this file.
// Stryker disable BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression, ObjectLiteral: process entry point, exercised only by spawning the script
const IS_MAIN = getIsEntryPoint(import.meta.url)
if (IS_MAIN) {
  run(process.argv.slice(2), {
    log: (text) => process.stdout.write(text),
    error: (text) => console.error(text),
  })
    .then((code) => {
      process.exitCode = code
    })
    .catch((err) => {
      console.error(err)
      process.exitCode = 1
    })
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression, ObjectLiteral
