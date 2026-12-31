import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  applyComment,
  getCommentBody,
  parseComments,
  planComment,
} from "../scripts/report/comment.mjs"
import { collect } from "../scripts/report/collect.mjs"
import { MARKER, render } from "../scripts/report/render.mjs"
import { run } from "../scripts/report/run.mjs"
import {
  getBenchmarkMovement,
  bundleSizes,
  getContractDiffs,
  getManagedChanges,
} from "../scripts/report/sections.mjs"
import type { GhResult } from "../scripts/github/ruleset.mjs"
import { getEmptyHooksPath } from "./support.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-report-sections-"))
  getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q", "-b", "main")
  getGit("config", "core.hooksPath", getEmptyHooksPath())
  getGit("config", "user.email", "t@example.test")
  getGit("config", "user.name", "t")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getGit = (...args: string[]): string =>
  spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout
const put = (file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), text)
}
const commit = (): void => {
  getGit("add", "-A")
  getGit("commit", "-q", "-m", "x")
}
const getResults = (median: number, std = 0.5) =>
  JSON.stringify({
    results: {
      parse: {
        tiers: { small: { status: "completed", totalMs: { medianMs: median, stdDevMs: std } } },
      },
    },
  })

describe("getContractDiffs", () => {
  it("takes the API and surface checks' own words, API first, and nothing else", () => {
    const checks = [
      { id: "SurfaceContract", outcome: "pass", rationale: "Surface: 2 flags added." },
      { id: "Other", outcome: "pass", rationale: "x" },
      { id: "ApiContract", outcome: "fail", rationale: "Contract impact: breaking.\n\nMore." },
    ]
    expect(getContractDiffs(checks)).toEqual([
      { check: "ApiContract", outcome: "fail", text: "Contract impact: breaking.\n\nMore." },
      { check: "SurfaceContract", outcome: "pass", text: "Surface: 2 flags added." },
    ])
  })
  it("returns nothing when the contract has not run or a check said nothing", () => {
    expect(getContractDiffs(undefined)).toEqual([])
    expect(getContractDiffs([{ id: "ApiContract", outcome: "pass", rationale: "  " }])).toEqual([])
    expect(
      getContractDiffs([{ id: "ApiContract", outcome: "pass", rationale: "\n a \n" }]),
    ).toEqual([{ check: "ApiContract", outcome: "pass", text: "a" }])
  })
})

describe("getBenchmarkMovement", () => {
  it("lists each tier whose median moved against the base, largest move first, with its spread", () => {
    put("benchmarks/suite/results.json", getResults(10))
    put("benchmarks/other/results.json", getResults(10))
    commit()
    put("benchmarks/suite/results.json", getResults(12, 0.25))
    put("benchmarks/other/results.json", getResults(10))
    expect(getBenchmarkMovement(dir, "main")).toEqual([
      {
        suite: "suite",
        group: "parse",
        tier: "small",
        from: 10,
        to: 12,
        percent: 20,
        spreadMs: 0.25,
      },
    ])
  })
  it("puts the largest move first, whichever way it went, and leaves out what the base cannot be compared on", () => {
    const getTiers = (medians: Record<string, number>) => ({
      tiers: Object.fromEntries(
        Object.entries(medians).map(([tier, medianMs]) => [
          tier,
          { status: "completed", totalMs: { medianMs } },
        ]),
      ),
    })
    const putResults = (results: unknown) =>
      put("benchmarks/suite/results.json", JSON.stringify({ results }))
    putResults({ parse: getTiers({ a: 10, b: 10, c: 10, zero: 0 }) })
    commit()
    putResults({
      parse: getTiers({ a: 11, b: 5, c: 13, zero: 1, added: 1 }),
      more: getTiers({ a: 1 }),
    })
    const moved = getBenchmarkMovement(dir, "main")
    expect(moved.map(({ tier, percent }) => [tier, percent])).toEqual([
      ["b", -50],
      ["c", 30],
      ["a", 10],
    ])
    expect(moved[0]).toEqual({
      suite: "suite",
      group: "parse",
      tier: "b",
      from: 10,
      to: 5,
      percent: -50,
      spreadMs: undefined,
    })
  })
  it("says nothing for results that are not JSON, here or on the base", () => {
    put("benchmarks/suite/results.json", "{")
    commit()
    expect(getBenchmarkMovement(dir, "main")).toEqual([])
    put("benchmarks/suite/results.json", getResults(12))
    expect(getBenchmarkMovement(dir, "main")).toEqual([])
    commit()
    put("benchmarks/suite/results.json", "{")
    expect(getBenchmarkMovement(dir, "main")).toEqual([])
  })
  it("says nothing for a suite with no results on the base", () => {
    put("README.md", "x")
    commit()
    put("benchmarks/suite/results.json", getResults(12))
    expect(getBenchmarkMovement(dir, "main")).toEqual([])
    expect(getBenchmarkMovement(path.join(dir, "missing"), "main")).toEqual([])
  })
})

describe("bundleSizes", () => {
  const getSummary = (bytes: number) =>
    JSON.stringify({ entries: [{ label: "main", gzipBytes: bytes, maxGzipBytes: 5000 }] })
  it("gives each entry with its budget and its change from the base when the base has a figure", () => {
    put("coverage/size-summary.json", getSummary(1000))
    commit()
    put("coverage/size-summary.json", getSummary(1200))
    expect(bundleSizes(dir, "main")).toEqual([
      { label: "main", gzipBytes: 1200, budget: 5000, before: 1000 },
    ])
  })
  it("has no change to give when the base has no figure, and nothing before `size --json` ran", () => {
    put("README.md", "x")
    commit()
    expect(bundleSizes(dir, "main")).toEqual([])
    put("coverage/size-summary.json", getSummary(900))
    expect(bundleSizes(dir, "main")).toEqual([
      { label: "main", gzipBytes: 900, budget: 5000, before: undefined },
    ])
  })
})

describe("bundleSizes, from a summary that is not what `size --json` writes", () => {
  const FILE = "coverage/size-summary.json"
  const main = { label: "main", gzipBytes: 900, maxGzipBytes: 5000 }
  it("leaves out an entry with no size, and compares by label", () => {
    put(
      FILE,
      JSON.stringify({
        entries: [null, { label: "other", gzipBytes: 1 }, { label: "main", gzipBytes: "2" }],
      }),
    )
    commit()
    put(FILE, JSON.stringify({ entries: [null, main, { label: "other", gzipBytes: "9" }] }))
    expect(bundleSizes(dir, "main")).toEqual([
      { label: "main", gzipBytes: 900, budget: 5000, before: undefined },
    ])
  })
  it("gives nothing when the summary is not JSON or lists no entries", () => {
    put("README.md", "x")
    commit()
    for (const text of ["{", "null", "{}", '{"entries":{}}']) {
      put(FILE, text)
      expect(bundleSizes(dir, "main"), text).toEqual([])
    }
  })
})

describe("getManagedChanges", () => {
  it("keeps the files the standard manages", () => {
    const files = [
      { path: ".github/workflows/release.yml", status: "M" },
      { path: "src/index.ts", status: "M" },
      { path: "SUPPORT.md", status: "A" },
    ]
    expect(getManagedChanges(files)).toEqual([files[0], files[2]])
  })
})

describe("the report carries the new sections", () => {
  it("collects and renders API, surface, benchmarks, sizes and managed files, each only when it has facts", () => {
    put("README.md", "x")
    put("benchmarks/suite/results.json", getResults(10))
    commit()
    put("benchmarks/suite/results.json", getResults(15))
    put("SUPPORT.md", "support")
    put(
      "reports/contract/report.json",
      JSON.stringify({
        checks: [
          { id: "ApiContract", outcome: "pass", rationale: "Contract impact: 1 export added." },
        ],
      }),
    )
    const text = render(collect(dir, "main"))
    expect(text).toContain("## Public API")
    expect(text).toContain("> Contract impact: 1 export added.")
    expect(text).toContain("## Benchmark movement")
    expect(text).toContain("+50.0%")
    expect(text).toContain("## Files the standard manages")
    expect(text).toContain("`SUPPORT.md` (A)")
    expect(text).not.toContain("## Bundle size")
    expect(text).not.toContain("## Command-line surface")
  })

  it("cuts a long check message and points at the full report", () => {
    const long = Array.from({ length: 30 }, (_, index) => `line ${String(index)}`).join("\n")
    const text = render({
      package: "p",
      version: undefined,
      base: "main",
      head: "",
      files: [],
      changesets: [],
      exceptions: [],
      decisions: [],
      dependencies: [],
      checks: undefined,
      contracts: [{ check: "SurfaceContract", outcome: "pass", text: long }],
    })
    expect(text).toContain("## Command-line surface")
    expect(text).toContain("> line 11")
    expect(text).not.toContain("> line 12")
    expect(text).toContain("The rest is in reports/contract/report.json.")
  })

  it("renders the bundle size change and what has no base figure", () => {
    const text = render({
      package: "p",
      version: undefined,
      base: "main",
      head: "",
      files: [],
      changesets: [],
      exceptions: [],
      decisions: [],
      dependencies: [],
      checks: undefined,
      sizes: [
        { label: "a", gzipBytes: 1200, budget: 5000, before: 1000 },
        { label: "b", gzipBytes: 100, budget: 200, before: undefined },
      ],
    })
    expect(text).toContain("| a | 1200 B | 5000 B | +200 B |")
    expect(text).toContain("| b | 100 B | 200 B | no figure on the base |")
  })
})

const getGhStub = (answers: Record<string, Partial<GhResult>>) => {
  const calls: { args: string[]; input?: string }[] = []
  return {
    calls,
    client: {
      gh: (args: string[], input?: string): GhResult => {
        calls.push({ args, ...(input === undefined ? {} : { input }) })
        return { status: 0, stdout: "", stderr: "", ...(answers[args.slice(0, 2).join(" ")] ?? {}) }
      },
    },
  }
}
const LIST = "api repos/acme/widgets/issues/9/comments"

describe("the pull request comment", () => {
  it("opens with the marker and reads comments one object per line", () => {
    expect(getCommentBody("body")).toBe(`${MARKER}\nbody`)
    expect(
      parseComments(
        '{"id":1,"body":"a"}\nnot json\n{"id":"x","body":"c"}\n{"id":3}\nnull\n\n{"id":2,"body":"b"}\n',
      ),
    ).toEqual([
      { id: 1, body: "a" },
      { id: 2, body: "b" },
    ])
  })

  it("posts a new comment when none carries the marker, and sends nothing on a dry run", () => {
    const { client, calls } = getGhStub({
      [LIST.split(" ").slice(0, 2).join(" ")]: { stdout: '{"id":1,"body":"someone else"}\n' },
    })
    const plan = planComment({
      client,
      owner: "acme",
      repo: "widgets",
      pullRequest: 9,
      report: "R",
    })
    expect(plan).toMatchObject({ ok: true, action: "create", method: "POST" })
    expect(calls.map((call) => call.args)).toEqual([
      [...LIST.split(" "), "--paginate", "--jq", ".[] | {id: .id, body: .body}"],
    ])
    expect(applyComment(plan, client, { dryRun: true })).toEqual({
      ok: true,
      message: `dry run, nothing sent: would post the report as a new comment. Request POST repos/acme/widgets/issues/9/comments, ${String(MARKER.length + 2)} characters.`,
    })
    expect(calls.filter((call) => call.args.includes("-X"))).toEqual([])
    expect(applyComment(plan, client)).toEqual({ ok: true, message: "posted the report comment." })
    expect(calls.at(-1)?.args).toEqual([
      "api",
      "-X",
      "POST",
      "repos/acme/widgets/issues/9/comments",
      "--input",
      "-",
    ])
    expect(JSON.parse(calls.at(-1)?.input ?? "{}")).toEqual({ body: `${MARKER}\nR` })
  })

  it("updates the comment that has the marker, in place, and leaves a current one alone", () => {
    const old = JSON.stringify({ id: 42, body: `${MARKER}\nold` })
    const current = JSON.stringify({ id: 42, body: `${MARKER}\nR` })
    const key = LIST.split(" ").slice(0, 2).join(" ")
    const stale = getGhStub({ [key]: { stdout: `${old}\n` } })
    const plan = planComment({
      client: stale.client,
      owner: "acme",
      repo: "widgets",
      pullRequest: 9,
      report: "R",
    })
    expect(plan).toMatchObject({
      ok: true,
      action: "update",
      method: "PATCH",
      endpoint: "repos/acme/widgets/issues/comments/42",
    })
    expect(applyComment(plan, stale.client, { dryRun: true }).message).toContain(
      "would update the existing report comment. Request PATCH ",
    )
    expect(applyComment(plan, stale.client).message).toBe("updated the report comment.")
    const fresh = getGhStub({ [key]: { stdout: `${current}\n` } })
    const same = planComment({
      client: fresh.client,
      owner: "acme",
      repo: "widgets",
      pullRequest: 9,
      report: "R",
    })
    expect(same).toMatchObject({ ok: true, action: "none" })
    expect(applyComment(same, fresh.client)).toEqual({
      ok: true,
      message: "the pull request comment is already current.",
    })
  })

  it("says what failed when the comments cannot be listed or the write is refused", () => {
    const key = LIST.split(" ").slice(0, 2).join(" ")
    const bad = getGhStub({ [key]: { status: 1, stderr: "HTTP 404\n" } })
    const plan = planComment({
      client: bad.client,
      owner: "acme",
      repo: "widgets",
      pullRequest: 9,
      report: "R",
    })
    expect(applyComment(plan, bad.client)).toEqual({
      ok: false,
      message:
        "could not list the comments on acme/widgets#9: HTTP 404. Check that gh is signed in and that the pull request number is right.",
    })
    const refused = getGhStub({
      [key]: { stdout: "" },
      "api -X": { status: 1, stderr: "HTTP 403\n" },
    })
    const create = planComment({
      client: refused.client,
      owner: "acme",
      repo: "widgets",
      pullRequest: 9,
      report: "R",
    })
    expect(applyComment(create, refused.client)).toEqual({
      ok: false,
      message: "could not post the report as a new comment: HTTP 403",
    })
  })
})

describe("report --comment", () => {
  const getIo = () => {
    const out: string[] = []
    const err: string[] = []
    return {
      out,
      err,
      io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    }
  }
  const key = LIST.split(" ").slice(0, 2).join(" ")

  it("needs a pull request number, and refuses comment options without --comment", () => {
    put("README.md", "x")
    commit()
    const h = getIo()
    expect(run({ argv: ["--comment"], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("--comment needs the pull request number")
    const h2 = getIo()
    expect(run({ argv: ["--pr", "9"], cwd: dir, io: h2.io })).toBe(1)
    expect(h2.err.join("")).toContain("belong to --comment")
  })

  it("on a dry run prints the request and sends nothing", () => {
    put("README.md", "x")
    commit()
    const { client, calls } = getGhStub({ [key]: { stdout: "" } })
    const h = getIo()
    const status = run({
      argv: ["--comment", "--pr", "9", "--repo", "acme/widgets", "--dry-run", "--base", "main"],
      cwd: dir,
      io: h.io,
      hooks: { client },
    })
    expect(status).toBe(0)
    expect(h.out.join("")).toContain("dry run, nothing sent")
    expect(h.out.join("")).not.toContain("# ")
    expect(calls.filter((call) => call.args.includes("-X"))).toEqual([])
  })

  it("names the repository when none was given and origin names none", () => {
    put("README.md", "x")
    commit()
    const h = getIo()
    expect(
      run({
        argv: ["--comment", "--pr", "9", "--base", "main"],
        cwd: dir,
        io: h.io,
        hooks: {
          client: getGhStub({}).client,
          resolve: () => undefined,
        },
      }),
    ).toBe(1)
    expect(h.err.join("")).toContain("Give it as --repo <owner/repo>")
    const h2 = getIo()
    expect(
      run({
        argv: ["--comment", "--pr", "9", "--repo", "nonsense", "--base", "main"],
        cwd: dir,
        io: h2.io,
        hooks: {
          client: getGhStub({}).client,
        },
      }),
    ).toBe(1)
  })

  it("uses the repository origin names", () => {
    put("README.md", "x")
    commit()
    const { client } = getGhStub({ [key]: { stdout: "" } })
    const h = getIo()
    expect(
      run({
        argv: ["--comment", "--pr", "9", "--dry-run", "--base", "main"],
        cwd: dir,
        io: h.io,
        hooks: {
          client,
          resolve: () => ({ owner: "acme", repo: "widgets" }),
        },
      }),
    ).toBe(0)
  })

  const getRefusalOf = (argv: string[]) => {
    const h = getIo()
    expect(run({ argv, cwd: dir, io: h.io })).toBe(1)
    return h.err.join("")
  }

  it("refuses each argument it cannot use, naming it", () => {
    expect(getRefusalOf(["--comment", "--pr", "9", "--repo"])).toMatch(
      /^report: --repo needs a value\.\n/u,
    )
    expect(getRefusalOf(["--repo", "acme/widgets"])).toContain("belong to --comment")
    for (const pr of ["0", "x1", "1x", "1 2"])
      expect(getRefusalOf(["--comment", "--pr", pr]), pr).toContain(
        "--comment needs the pull request number",
      )
    const long = `--${"x".repeat(80)}`
    expect(getRefusalOf(["--base", long])).toContain(`report: --base "--${"x".repeat(58)}"`)
  })

  it("takes a pull request number of any length, and only an owner and a name as the repository", () => {
    put("README.md", "x")
    commit()
    const { client, calls } = getGhStub({})
    const getStatus = (repository: string) =>
      run({
        argv: ["--comment", "--pr", "12", "--repo", repository, "--dry-run", "--base", "main"],
        cwd: dir,
        io: getIo().io,
        hooks: { client },
      })
    for (const wrong of ["/acme/widgets", "acme/widgets/x", "acme widgets"])
      expect(getStatus(wrong), wrong).toBe(1)
    expect(calls).toEqual([])
    expect(getStatus("acme/widgets")).toBe(0)
    expect(calls[0]?.args[1]).toBe("repos/acme/widgets/issues/12/comments")
  })

  it("reads the repository from origin when none is given", () => {
    put("README.md", "x")
    commit()
    getGit("remote", "add", "origin", "https://github.com/acme/widgets.git")
    const { client, calls } = getGhStub({})
    const argv = ["--comment", "--pr", "9", "--dry-run", "--base", "main"]
    expect(run({ argv, cwd: dir, io: getIo().io, hooks: { client } })).toBe(0)
    expect(calls[0]?.args[1]).toBe("repos/acme/widgets/issues/9/comments")
  })

  it("prints a failure to the error output, and exits 1", () => {
    put("README.md", "x")
    commit()
    const { client } = getGhStub({ [key]: { status: 1, stderr: "HTTP 404" } })
    const h = getIo()
    const argv = ["--comment", "--pr", "9", "--repo", "acme/widgets", "--base", "main"]
    expect(run({ argv, cwd: dir, io: h.io, hooks: { client } })).toBe(1)
    expect(h.out).toEqual([])
    expect(h.err.join("")).toBe(
      "[report] could not list the comments on acme/widgets#9: HTTP 404. Check that gh is signed in and that the pull request number is right.\n",
    )
  })
})
