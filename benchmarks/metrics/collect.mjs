// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The weekly metrics of the goals table (docs/goals.md): each one measured from a source a script can read, never
// typed in. `.github/workflows/metrics.yml` runs `benchmarks/metrics/run-metrics.mjs`, which calls these functions and appends one
// line to `benchmarks/history/metrics.jsonl`. A metric whose source could not be read is recorded with an `error`
// sentence, never with a guessed number.
//
// Every function here is pure: the reads of the repository, GitHub and npm come in as arguments, so a test feeds
// them canned data.

import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"

/** The version of the line `buildEntry` writes. */
export const METRICS_SCHEMA_VERSION = 1

/** A pull request counts toward the first-try rate when its first run of the workflow ended in one of these. */
const DECIDED = new Set(["success", "failure", "timed_out", "startup_failure"])

/**
 * @param {string} root - the package root.
 * @returns {{ standard: number, optional: number }} how many checks `checks/standard.ts` schedules and how many
 *   `checks/optional.ts` lets a package turn on by name.
 */
export function countChecks(root) {
  const standard = readFileSync(path.join(root, "checks/standard.ts"), "utf8")
  const body = standard.split(/export function createStandardChecks\([^)]*\)/u)[1] ?? ""
  const optional = readFileSync(path.join(root, "checks/optional.ts"), "utf8")
  return {
    standard: [...body.matchAll(/^ {4}(\w+): /gm)].length,
    optional: [...optional.matchAll(/^ {2}(\w+): \{\s*check: /gm)].length,
  }
}

/**
 * @param {string} root - the package root.
 * @returns {{ inForce: number, registries: Record<string, number> }} the records in `.repo-contract/exceptions/*.json`,
 *   in total and per registry.
 */
export function countExceptions(root) {
  const dir = path.join(root, ".repo-contract", "exceptions")
  /** @type {Record<string, number>} */
  const registries = Object.create(null)
  let inForce = 0
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
    const parsed = JSON.parse(readFileSync(path.join(dir, name), "utf8"))
    const count = Array.isArray(parsed.exceptions) ? parsed.exceptions.length : 0
    registries[name.replace(/\.json$/, "")] = count
    inForce += count
  }
  return { inForce, registries }
}

/**
 * The share of pull requests whose first run of one workflow was green.
 * @param {readonly { name?: string, conclusion: string | null, created_at: string, pull_requests?: readonly { number: number }[] }[]} runs -
 *   workflow runs as the GitHub API returns them.
 * @param {{ workflow: string, since: string }} options - the workflow's name and the first day (`YYYY-MM-DD`) counted.
 * @returns {{ pullRequests: number, green: number, rate: number | null }} `rate` is `null` with no pull request, never 0.
 */
export function getFirstTryRate(runs, { workflow, since }) {
  /** @type {Map<number, { at: string, conclusion: string | null }>} */
  const first = new Map()
  for (const run of runs) {
    if (run.name !== workflow || run.created_at.slice(0, 10) < since) continue
    for (const pull of run.pull_requests ?? []) {
      const seen = first.get(pull.number)
      if (seen === undefined || run.created_at < seen.at) {
        first.set(pull.number, { at: run.created_at, conclusion: run.conclusion })
      }
    }
  }
  const decided = [...first.values()].filter((run) => DECIDED.has(run.conclusion ?? ""))
  const green = decided.filter((run) => run.conclusion === "success").length
  return {
    pullRequests: decided.length,
    green,
    rate: decided.length === 0 ? null : Math.round((green / decided.length) * 1000) / 10,
  }
}

/**
 * @param {readonly { tag_name: string, assets?: readonly { download_count: number }[] }[]} releases - as the API returns them.
 * @returns {{ releases: number, downloads: number }} release assets downloaded, summed over every release.
 */
export function releaseDownloads(releases) {
  let downloads = 0
  for (const release of releases) {
    for (const asset of release.assets ?? []) downloads += asset.download_count
  }
  return { releases: releases.length, downloads }
}

/**
 * @param {{ date: string, commit: string, checks: object, exceptions: object, firstTryCi: object, adoption: object }} parts
 * @returns {{ schemaVersion: number, date: string } & Record<string, unknown>} one history line.
 */
export function buildEntry(parts) {
  return { schemaVersion: METRICS_SCHEMA_VERSION, ...parts }
}

/**
 * Appends a line unless the file already ends with a line of the same date, so a re-run the same day is harmless.
 * @param {string} history - the current text of the `.jsonl` file (empty for a new file).
 * @param {{ date: string }} entry - the line to add.
 * @returns {string} the new text, or the old text when the last line has `entry.date`.
 */
export function appendLine(history, entry) {
  const lines = history.split("\n").filter((line) => line.trim() !== "")
  const last = lines.at(-1)
  if (last !== undefined && JSON.parse(last).date === entry.date) return history
  return [...lines, JSON.stringify(entry)].join("\n") + "\n"
}
