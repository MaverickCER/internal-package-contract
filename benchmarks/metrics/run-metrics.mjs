// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The command behind `npm run metrics` and the weekly `.github/workflows/metrics.yml`: measures the goals table's
// metrics (benchmarks/metrics/collect.mjs) and appends one line to benchmarks/history/metrics.jsonl.
//
//   node benchmarks/metrics/run-metrics.mjs --repos owner/a,owner/b [--workflow CI] [--package <npm name>] [--commit <sha>]
//
// It reads GitHub through the `gh` CLI, which uses its own login or the token the workflow passes to it, and npm's
// download API for `--package`. A source that cannot be read becomes `{ "error": "<sentence>" }` in the line.
// A process entry point only: the logic is tested in test/metrics-collect.test.ts.
import { sync as spawnSync } from "cross-spawn"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import {
  appendLine,
  buildEntry,
  countChecks,
  countExceptions,
  getFirstTryRate,
  releaseDownloads,
} from "./collect.mjs"
import { writeFileAtomic } from "../../scripts/write-file-atomic.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const WINDOW_DAYS = 90
const ARGV = process.argv.slice(2)
const getOption = (name, fallback) => {
  const at = ARGV.indexOf(name)
  return at === -1 ? fallback : (ARGV[at + 1] ?? fallback)
}

function getGh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  if (result.status !== 0)
    throw new Error(
      `gh ${args[0] ?? ""} failed: ${String(result.stderr).trim()}. Run \`gh auth status\` and log in, or pass the workflow's token to gh as GH_TOKEN.`,
    )
  return JSON.parse(result.stdout)
}

const TODAY = new Date()
const DATE = TODAY.toISOString().slice(0, 10)
const SINCE = new Date(TODAY.getTime() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)
const REPOS = getOption("--repos", "")
  .split(",")
  .filter((repo) => repo !== "")
const WORKFLOW = getOption("--workflow", "CI")

/** @type {Record<string, unknown>} */
const FIRST_TRY = {
  windowDays: WINDOW_DAYS,
  since: SINCE,
  workflow: WORKFLOW,
  repos: Object.create(null),
}
/** @type {Record<string, unknown>} */
const RELEASES = Object.create(null)
for (const repo of REPOS) {
  try {
    const runs = getGh([
      "api",
      "--paginate",
      "--slurp",
      `repos/${repo}/actions/runs?event=pull_request&created=>=${SINCE}&per_page=100`,
    ]).flatMap((page) => page.workflow_runs ?? [])
    FIRST_TRY.repos[repo] = getFirstTryRate(runs, { workflow: WORKFLOW, since: SINCE })
  } catch (error) {
    FIRST_TRY.repos[repo] = { error: String(error instanceof Error ? error.message : error) }
  }
  try {
    RELEASES[repo] = releaseDownloads(
      getGh(["api", "--paginate", "--slurp", `repos/${repo}/releases?per_page=100`]).flat(),
    )
  } catch (error) {
    RELEASES[repo] = { error: String(error instanceof Error ? error.message : error) }
  }
}

const ADOPTION = { githubReleases: RELEASES }
const PACKAGE_NAME = getOption("--package", "")
if (PACKAGE_NAME !== "") {
  try {
    const response = await fetch(
      `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(PACKAGE_NAME)}`,
    )
    const body = await response.json()
    ADOPTION.npmLastWeek =
      response.ok && typeof body.downloads === "number"
        ? { package: PACKAGE_NAME, downloads: body.downloads }
        : { package: PACKAGE_NAME, error: `npm answered ${String(response.status)}` }
  } catch (error) {
    ADOPTION.npmLastWeek = {
      package: PACKAGE_NAME,
      error: String(error instanceof Error ? error.message : error),
    }
  }
}

const ENTRY = buildEntry({
  date: DATE,
  commit: getOption("--commit", "unknown"),
  checks: countChecks(ROOT),
  exceptions: countExceptions(ROOT),
  firstTryCi: FIRST_TRY,
  adoption: ADOPTION,
})
const FILE = path.join(ROOT, "benchmarks", "history", "metrics.jsonl")
mkdirSync(path.dirname(FILE), { recursive: true })
const BEFORE = existsSync(FILE) ? readFileSync(FILE, "utf8") : ""
const AFTER = appendLine(BEFORE, ENTRY)
if (AFTER === BEFORE) console.log(`metrics.jsonl already has a line for ${DATE}; nothing appended.`)
else {
  writeFileAtomic(FILE, AFTER)
  console.log(`Appended the ${DATE} line to benchmarks/history/metrics.jsonl.`)
}
