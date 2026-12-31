// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The parts of a change report that need more than one source: what the last contract run said about the public API
// and the CLI surface, how the benchmark medians and the bundle sizes moved against the base, and which files the
// standard manages were touched. Each reads what the repository already holds and invents no figure; a part with no
// source returns nothing, and the report leaves it out.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { getResultsToMeasurements } from "../benchmark/lib/results.mjs"
import {
  getCurrentResults,
  getSuiteDirectories,
  getSuiteFile,
} from "../benchmark/results-location.mjs"
import { COPIES, MANAGED } from "../managed-files/inspect.mjs"

/** Where `size --json` writes the measured entry points. */
export const SIZE_SUMMARY = "coverage/size-summary.json"

/**
 * @param {string} cwd - the repository.
 * @param {string} base - the ref to read from.
 * @param {string} file - the file, from the repository's root.
 * @returns {any} the JSON the file holds on the base; nothing when the base has no such file.
 */
const getBaseJson = (cwd, base, file) =>
  parse(String(spawnSync("git", ["show", `${base}:${file}`], { cwd, maxBuffer: Infinity }).stdout))

/**
 * @param {string} text - JSON text.
 * @returns {any} the parsed value, or `undefined` for text that is not JSON.
 */
function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    // Not JSON: there is no value to give.
  }
}

/**
 * What the last contract run said about the public API and the CLI surface, in the checks' own words.
 * @param {{ id: string, outcome: string, rationale: string }[] | undefined} checks - the last run's results.
 * @returns {{ check: string, outcome: string, text: string }[]} one entry per check that ran: `ApiContract`, then `SurfaceContract`.
 */
export function getContractDiffs(checks) {
  return ["ApiContract", "SurfaceContract"].flatMap((id) => {
    const found = checks?.find((check) => check.id === id)
    return found === undefined || found.rationale.trim() === ""
      ? []
      : [{ check: id, outcome: found.outcome, text: found.rationale.trim() }]
  })
}

/**
 * @param {string} cwd - the repository.
 * @param {string} base - the ref to measure against.
 * @returns {{ suite: string, group: string, tier: string, from: number, to: number, percent: number, spreadMs: number | undefined }[]}
 *   every benchmark tier whose median moved, largest move first. A suite with no results here or on the base has none.
 */
export function getBenchmarkMovement(cwd, base) {
  const rows = []
  for (const suite of getSuiteDirectories(cwd)) {
    const now = parse(
      readFileSync(/** @type {string} */ (getCurrentResults(cwd, suite))).toString(),
    )
    const before = getBaseJson(cwd, base, getSuiteFile(suite, "results.json"))
    const to = getResultsToMeasurements(now)
    const from = getResultsToMeasurements(before)
    for (const [group, tiers] of Object.entries(to)) {
      for (const [tier, entry] of Object.entries(/** @type {Record<string, any>} */ (tiers))) {
        const earlier = from[group]?.[tier]?.medianMs
        // Nothing on the base to compare with: no such tier, or a median of 0, of which no share can be given.
        if (!earlier || earlier === entry.medianMs) continue
        rows.push({
          suite,
          group,
          tier,
          from: earlier,
          to: entry.medianMs,
          percent: ((entry.medianMs - earlier) / earlier) * 100,
          spreadMs: Number.isFinite(entry.stdDevMs) ? entry.stdDevMs : undefined,
        })
      }
    }
  }
  return rows.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent))
}

/** @param {any} summary - what `size --json` wrote, if anything. @returns {any[]} its entries that hold a size. */
const listMeasured = (summary) =>
  Array.isArray(summary?.entries)
    ? summary.entries.filter((entry) => typeof entry?.gzipBytes === "number")
    : []

/**
 * @param {string} cwd - the repository.
 * @param {string} base - the ref to measure against.
 * @returns {{ label: string, gzipBytes: number, budget: number, before: number | undefined }[]} each measured entry point
 *   with its budget, and its size on the base when the base committed a summary. Nothing when `size --json` has not run.
 */
export function bundleSizes(cwd, base) {
  const file = path.join(cwd, SIZE_SUMMARY)
  if (!existsSync(file)) return []
  const earlier = listMeasured(getBaseJson(cwd, base, SIZE_SUMMARY))
  return listMeasured(parse(readFileSync(file).toString())).map((entry) => ({
    label: String(entry.label),
    gzipBytes: entry.gzipBytes,
    budget: Number(entry.maxGzipBytes),
    before: earlier.find((candidate) => candidate.label === entry.label)?.gzipBytes,
  }))
}

/**
 * @param {{ path: string, status: string }[]} files - the files the change touches.
 * @returns {{ path: string, status: string }[]} those the standard manages: its workflows, the Changesets config,
 *   shared documents and enrolled copies, as `sync` lists them.
 */
export function getManagedChanges(files) {
  const managed = new Set([...MANAGED, ...COPIES].map((entry) => entry.to))
  return files.filter((file) => managed.has(file.path))
}
