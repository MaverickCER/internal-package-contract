// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The mutation badge a package publishes beside its coverage badge, and the details file beside it.
//
//   node node_modules/@maverickcer/internal-package-contract/scripts/run-mutation-badge.mjs [--report reports/mutation/mutation.json] [--out docs/mutation-badge.json]
//
// Reads a Stryker JSON report. The score is the share of applicable mutants the tests detect. Killed,
// RuntimeError and CompileError count as detected. Ignored mutants leave the denominator. Survived, NoCoverage
// and Timeout stay in it, so a timeout lowers the score exactly as a survivor does.
//
// A missing or unparseable report exits 1 and writes nothing, so a badge is never written from nothing. So
// does a report with no applicable mutant. An unknown argument exits 2. This is a publishing helper, not a
// contract check: the `Mutation` check, not this badge, decides whether a score is acceptable.

import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { MUTATION_MEANING } from "./meaning.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

const DETECTED = new Set(["Killed", "RuntimeError", "CompileError"])
const APPLICABLE = new Set([...DETECTED, "Survived", "NoCoverage", "Timeout"])
const USAGE =
  "Usage: run-mutation-badge [--report reports/mutation/mutation.json] [--out docs/mutation-badge.json]\n"

/**
 * @param {{ files?: Record<string, { mutants?: { status: string }[] }> }} report - a Stryker JSON report.
 * @returns {number | undefined} the score in percent, or undefined when no mutant was applicable.
 */
export function getMutationScore(report) {
  // Stryker disable next-line ArrayDeclaration: equivalent -- an element without a recognised status is filtered out below.
  const mutants = Object.values(report.files ?? {}).flatMap((file) => file.mutants ?? [])
  const applicable = mutants.filter((mutant) => APPLICABLE.has(mutant.status))
  if (applicable.length === 0) return undefined
  return (
    (applicable.filter((mutant) => DETECTED.has(mutant.status)).length / applicable.length) * 100
  )
}

/**
 * @param {number} percent
 * @returns {{ schemaVersion: 1, label: string, message: string, color: string }} a shields.io endpoint badge.
 */
export function getMutationBadge(percent) {
  const color = percent >= 95 ? "brightgreen" : percent >= 80 ? "yellow" : "red"
  return {
    schemaVersion: 1,
    label: "mutation",
    message: `${percent.toFixed(1)}% (detected of applicable)`,
    color,
  }
}

/**
 * @param {{ files?: Record<string, { mutants?: { status: string }[] }> }} report - a Stryker JSON report.
 * @param {number} percent - the score {@link getMutationScore} gave it.
 * @returns {object} the same score, what it is, and how many mutants of each status it is made of.
 */
export function getMutationDetails(report, percent) {
  /** @type {Record<string, number>} */
  const byStatus = Object.create(null)
  for (const file of Object.values(report.files ?? {})) {
    for (const mutant of file.mutants ?? [])
      byStatus[mutant.status] = (byStatus[mutant.status] ?? 0) + 1
  }
  const count = (/** @type {Set<string>} */ statuses) =>
    Object.entries(byStatus).reduce((sum, [status, n]) => sum + (statuses.has(status) ? n : 0), 0)
  return {
    schemaVersion: 1,
    headline: {
      value: Number(percent.toFixed(1)),
      statistic: "share",
      of: "applicable mutants",
      meaning: MUTATION_MEANING,
    },
    detected: count(DETECTED),
    applicable: count(APPLICABLE),
    byStatus,
  }
}

/**
 * @param {string} badge - where the badge is written.
 * @returns {string} where its details go, beside it: `mutation-badge.json` has `mutation.json`, and any other name gets `.details.json`.
 */
export function getDetailsPathOf(badge) {
  return /-badge\.json$/.test(badge)
    ? badge.replace(/-badge\.json$/, ".json")
    : badge.replace(/(?:\.json)?$/, ".details.json")
}

function parseArgs(argv) {
  const args = {
    report: "reports/mutation/mutation.json",
    out: "docs/mutation-badge.json",
    errors: [],
  }
  // An iterator, so a flag takes the next argument as its value without an index to advance.
  const items = argv[Symbol.iterator]()
  for (const arg of items) {
    if (arg === "--report" || arg === "--out") {
      const next = items.next()
      // A flag with nothing after it is refused, not read as a path of `undefined`.
      if (next.done === true) args.errors.push(`${arg} needs a path after it`)
      else args[arg.slice(2)] = next.value
    } else args.errors.push(`unknown argument: ${arg}`)
  }
  return args
}

/**
 * @param {readonly string[]} argv
 * @param {string} cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {number} the exit code.
 */
export function run(argv, cwd, io) {
  const args = parseArgs(argv)
  if (args.errors.length > 0) {
    io.writeError(`[mutation-badge] ${args.errors[0]}\n${USAGE}`)
    return 2
  }
  const reportPath = path.resolve(cwd, args.report)
  let report
  try {
    report = JSON.parse(readFileSync(reportPath).toString())
  } catch {
    io.writeError(
      `[mutation-badge] ${args.report} is missing or not JSON. Run the mutation suite first, so the badge is never written from nothing.\n`,
    )
    return 1
  }
  const percent = getMutationScore(report)
  if (percent === undefined) {
    io.writeError(
      `[mutation-badge] ${args.report} has no applicable mutants, so there is nothing to score.\n`,
    )
    return 1
  }
  const outPath = path.resolve(cwd, args.out)
  mkdirSync(path.dirname(outPath), { recursive: true })
  writeFileAtomic(outPath, `${JSON.stringify(getMutationBadge(percent), null, 2)}\n`)
  const detailsPath = getDetailsPathOf(outPath)
  writeFileAtomic(detailsPath, `${JSON.stringify(getMutationDetails(report, percent), null, 2)}\n`)
  io.writeOut(
    `[mutation-badge] wrote ${args.out} and ${path.relative(path.resolve(cwd), detailsPath).split(path.sep).join("/")} (${percent.toFixed(1)}%)\n`,
  )
  return 0
}
