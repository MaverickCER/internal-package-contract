// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"
import { parse } from "yaml"
import { OPTIONAL_CHECKS } from "../checks/optional.js"
import { createStandardChecks } from "../checks/standard.js"
import {
  appendLine,
  buildEntry,
  countChecks,
  countExceptions,
  getFirstTryRate,
  releaseDownloads,
} from "../benchmarks/metrics/collect.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The checks are counted in their source text, so the tests need the text as it was written.
const ROOT = getSourceRoot(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."))
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")
const MADE: string[] = []
afterAll(() => {
  for (const dir of MADE) rmSync(dir, { recursive: true, force: true })
})

const run = ({
  number,
  at,
  conclusion,
  name = "CI",
}: {
  number: number
  at: string
  conclusion: string | null
  name?: string
}) => ({
  name,
  conclusion,
  created_at: at,
  pull_requests: [{ number }],
})

describe("countChecks", () => {
  // Frozen: the comparison below is derived from the code, so a parser that counts wrong could move with it.
  it("counts the frozen number of standard and optional checks", () => {
    expect(countChecks(ROOT)).toEqual({ standard: 64, optional: 4 })
  })

  it("counts the checks the standard and the optional list really declare", () => {
    expect(countChecks(ROOT)).toEqual({
      standard: Object.keys(createStandardChecks({})).length,
      optional: Object.keys(OPTIONAL_CHECKS).length,
    })
  })
})

describe("countExceptions", () => {
  it("counts the records of every registry and names each registry", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-metrics-"))
    MADE.push(dir)
    mkdirSync(path.join(dir, ".repo-contract", "exceptions"), { recursive: true })
    const write = (name: string, body: unknown) =>
      writeFileSync(path.join(dir, ".repo-contract", "exceptions", name), JSON.stringify(body))
    write("a.json", { exceptions: [{ id: "x" }, { id: "y" }] })
    write("b.json", { exceptions: [] })
    write("notes.txt", "not a registry")
    expect(countExceptions(dir)).toEqual({ inForce: 2, registries: { a: 2, b: 0 } })
  })

  it("reads this repository's own registries", () => {
    expect(countExceptions(ROOT).inForce).toBeGreaterThanOrEqual(0)
  })
})

describe("getFirstTryRate", () => {
  const options = { workflow: "CI", since: "2026-09-24" }

  it("judges a pull request by its earliest run, not its latest", () => {
    const runs = [
      run({ number: 1, at: "2026-10-01T10:00:00Z", conclusion: "failure" }),
      run({ number: 1, at: "2026-10-01T11:00:00Z", conclusion: "success" }),
      run({ number: 2, at: "2026-10-02T10:00:00Z", conclusion: "success" }),
    ]
    expect(getFirstTryRate(runs, options)).toEqual({ pullRequests: 2, green: 1, rate: 50 })
  })

  it("ignores other workflows, runs before the window and runs still going", () => {
    const runs = [
      run({ number: 1, at: "2026-10-01T10:00:00Z", conclusion: "success", name: "Release" }),
      run({ number: 2, at: "2026-09-23T23:59:59Z", conclusion: "failure" }),
      run({ number: 3, at: "2026-10-03T10:00:00Z", conclusion: null }),
      run({ number: 4, at: "2026-10-04T10:00:00Z", conclusion: "cancelled" }),
      run({ number: 5, at: "2026-10-05T10:00:00Z", conclusion: "success" }),
    ]
    expect(getFirstTryRate(runs, options)).toEqual({ pullRequests: 1, green: 1, rate: 100 })
  })

  it("counts a run on the first day of the window", () => {
    expect(
      getFirstTryRate(
        [run({ number: 1, at: "2026-09-24T00:00:00Z", conclusion: "success" })],
        options,
      ).pullRequests,
    ).toBe(1)
  })

  it("reports no rate, not 0, when no pull request ran", () => {
    expect(getFirstTryRate([], options)).toEqual({ pullRequests: 0, green: 0, rate: null })
  })

  it("rounds to one decimal", () => {
    const runs = [
      run({ number: 1, at: "2026-10-01T10:00:00Z", conclusion: "success" }),
      run({ number: 2, at: "2026-10-01T10:00:00Z", conclusion: "failure" }),
      run({ number: 3, at: "2026-10-01T10:00:00Z", conclusion: "failure" }),
    ]
    expect(getFirstTryRate(runs, options).rate).toBe(33.3)
  })

  it("skips a run attached to no pull request", () => {
    const loose = { name: "CI", conclusion: "success", created_at: "2026-10-01T10:00:00Z" }
    expect(getFirstTryRate([loose], options).pullRequests).toBe(0)
  })
})

describe("releaseDownloads", () => {
  it("sums the downloads of every asset of every release", () => {
    expect(
      releaseDownloads([
        { tag_name: "v1", assets: [{ download_count: 3 }, { download_count: 4 }] },
        { tag_name: "v2", assets: [] },
        { tag_name: "v3" },
      ]),
    ).toEqual({ releases: 3, downloads: 7 })
  })
})

describe("appendLine", () => {
  const getEntry = (date: string) =>
    buildEntry({ date, commit: "abc", checks: {}, exceptions: {}, firstTryCi: {}, adoption: {} })

  it("adds one line per date and leaves a same-day re-run alone", () => {
    const once = appendLine("", getEntry("2026-12-23"))
    expect(once.endsWith("\n")).toBe(true)
    expect(appendLine(once, getEntry("2026-12-23"))).toBe(once)
    const twice = appendLine(once, getEntry("2026-12-30"))
    expect(twice.trim().split("\n")).toHaveLength(2)
  })

  it("writes lines that parse and carry the schema version", () => {
    const line = JSON.parse(appendLine("", getEntry("2026-12-23")).trim())
    expect(line).toMatchObject({ schemaVersion: 1, date: "2026-12-23", commit: "abc" })
  })
})

describe("benchmarks/history/metrics.jsonl", () => {
  it("holds one parseable line per date, in date order, each with the measured fields", () => {
    const lines = read("benchmarks/history/metrics.jsonl").trim().split("\n")
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    const dates = entries.map((entry) => entry["date"] as string)
    expect(new Set(dates).size).toBe(dates.length)
    expect([...dates].sort()).toEqual(dates)
    for (const entry of entries) {
      expect(Object.keys(entry)).toEqual(
        expect.arrayContaining([
          "schemaVersion",
          "date",
          "commit",
          "checks",
          "exceptions",
          "firstTryCi",
          "adoption",
        ]),
      )
    }
  })
})

describe(".github/workflows/metrics.yml", () => {
  const text = read(".github/workflows/metrics.yml")
  const workflow = parse(text) as {
    on: { schedule: { cron: string }[]; workflow_dispatch: unknown }
    permissions: Record<string, string>
    jobs: {
      record: { permissions: Record<string, string>; steps: { run?: string; uses?: string }[] }
    }
  }

  it("runs once a week and by hand", () => {
    expect(workflow.on.schedule).toHaveLength(1)
    const fields = (workflow.on.schedule[0]?.cron ?? "").split(" ")
    expect(fields).toHaveLength(5)
    expect(fields.slice(2, 4)).toEqual(["*", "*"])
    expect(fields[4]).toMatch(/^[0-6]$/)
    expect(workflow.on).toHaveProperty("workflow_dispatch")
  })

  it("reads by default and writes only in the job that opens the pull request", () => {
    expect(workflow.permissions).toEqual({ contents: "read" })
    expect(workflow.jobs.record.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      actions: "write",
    })
  })

  it("measures with the script that appends to metrics.jsonl and commits only that file", () => {
    const runs = workflow.jobs.record.steps.map((step) => step.run ?? "").join("\n")
    expect(runs).toContain("node benchmarks/metrics/run-metrics.mjs")
    expect(runs).toContain("git add benchmarks/history/metrics.jsonl")
    expect(runs).not.toMatch(/git add (-A|\.)/)
  })

  it("pins every action to a commit", () => {
    for (const step of workflow.jobs.record.steps) {
      if (step.uses !== undefined) expect(step.uses).toMatch(/@[0-9a-f]{40}$/)
    }
  })

  it("measures the four repositories the goals page reports", () => {
    const line = text.split("\n").find((row) => row.includes("MaverickCER/")) ?? ""
    const repos = [...line.matchAll(/MaverickCER\/([\w-]+)/g)].map((match) => match[1])
    const goals = read("docs/goals.md")
    expect(repos).toHaveLength(4)
    for (const repo of repos) expect(goals).toContain(repo)
  })
})

describe("docs/goals.md", () => {
  const goals = read("docs/goals.md")
  const last = JSON.parse(
    read("benchmarks/history/metrics.jsonl").trim().split("\n").at(-1) ?? "{}",
  )

  it("states the check counts the metrics line holds, so the page cannot go stale unnoticed", () => {
    expect(goals).toContain(
      `${String(last.checks.standard)} standard, ${String(last.checks.optional)} optional`,
    )
  })

  it("states the first-try figures of the first metrics line", () => {
    const first = JSON.parse(read("benchmarks/history/metrics.jsonl").trim().split("\n")[0] ?? "{}")
    const repos = Object.values(first.firstTryCi.repos) as { pullRequests: number; green: number }[]
    const pulls = repos.reduce((sum, repo) => sum + repo.pullRequests, 0)
    const green = repos.reduce((sum, repo) => sum + repo.green, 0)
    expect(goals).toContain(`${String(green)} of ${String(pulls)} pull requests`)
    expect(goals).toContain(first.date)
  })

  it("opens with a sentence for its reader and ends with a Next link", () => {
    expect(goals.split("\n")[2]).toMatch(/^For /)
    expect(goals.trimEnd().split("\n").at(-1)).toMatch(/^\*\*Next:\*\* \[/)
  })
})

describe("docs/compared.md", () => {
  const page = read("docs/compared.md")
  const rows = page.split("\n").filter((line) => /^\| (A hand-kept|The |`)/.test(line))

  it("has a row for each tool the section names", () => {
    expect(rows).toHaveLength(5)
  })

  it("has the Sources heading that the rows' #sources links land on", () => {
    expect(page.split("\n")).toContain("## Sources")
  })

  it("gives every source a URL, a read date and a SHA-256, and every row a source", () => {
    // Each URL is an autolink (<https://...>): a bare URL in a table cell is not a link in every renderer.
    const sources = page
      .split("\n")
      .filter((line) => /^\| \d+ +\| <https:\/\/[^\s>]+> +\|/.test(line))
    expect(sources).toHaveLength(5)
    for (const line of sources) {
      expect(line).toMatch(/\| \d{4}-\d{2}-\d{2} \| [0-9a-f]{64} \|$/)
    }
    for (const row of rows) expect(row).toMatch(/\[\d(, \d)?\]\(#sources\)|\| none /)
  })
})
