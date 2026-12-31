import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getBinDirectories, run } from "../scripts/commit-stage/run.mjs"

const USAGE = "Usage: internal-package-contract commit-stage [--budget-ms <milliseconds>]\n"

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-commit-stage-exact-")))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

/** Runs the command on `a.ts` with each step taking the time given, on a clock that does not start at zero. */
const runWith = (options: {
  argv?: string[]
  /** how long prettier, eslint and secretlint take, in milliseconds */
  steps?: [number, number, number]
  failing?: string
}) => {
  const out: string[] = []
  const err: string[] = []
  const calls: string[][] = []
  const steps = [...(options.steps ?? [0, 0, 0])]
  let clock = 1_000_000
  const code = run({
    argv: options.argv ?? [],
    cwd: dir,
    io: { writeOut: (text) => out.push(text), writeError: (text) => err.push(text) },
    hooks: {
      packageRoot: "/pkg",
      staged: () => ["a.ts"],
      getNow: () => clock,
      exec: (command, args) => {
        calls.push([command, ...args])
        clock += steps.shift() ?? 0
        return { status: command === options.failing ? 1 : 0, stdout: "out;", stderr: "err;" }
      },
    },
  })
  return { code, out: out.join(""), err: err.join(""), calls }
}

describe("commit-stage, exactly", () => {
  it("prints each step and the total", () => {
    const result = runWith({ steps: [1000, 2000, 3000] })
    expect(result.code).toBe(0)
    expect(result.err).toBe("")
    expect(result.out).toBe(
      "[commit-stage] format: 1 file, 1.0 s, ok\n[commit-stage] lint: 1 file, 2.0 s, ok\n[commit-stage] secrets: 1 file, 3.0 s, ok\n[commit-stage] 6.0 s of the 10.0 s budget.\n",
    )
    expect(result.calls.at(-1)?.slice(-2)).toEqual(["--", "a.ts"])
  })

  it("passes a run that takes the whole budget, and fails one a millisecond over", () => {
    expect(runWith({ steps: [4000, 3000, 3000] }).code).toBe(0)
    expect(runWith({ steps: [4000, 3000, 3001] }).code).toBe(1)
  })

  it("names the slowest step wherever it comes, and the first of two as slow", () => {
    const getSlowest = (steps: [number, number, number]) => runWith({ steps }).err
    const getLine = (total: string, name: string, took: string) =>
      `[commit-stage] over budget: ${total} s against 10.0 s, and "${name}" took ${took} s. Commit fewer files at once, or find why that step is slow.\n`
    expect(getSlowest([9000, 1000, 2000])).toBe(getLine("12.0", "format", "9.0"))
    expect(getSlowest([1000, 9000, 2000])).toBe(getLine("12.0", "lint", "9.0"))
    expect(getSlowest([1000, 2000, 9000])).toBe(getLine("12.0", "secrets", "9.0"))
    expect(getSlowest([6000, 6000, 1000])).toBe(getLine("13.0", "format", "6.0"))
  })

  it("says a step failed, shows what it printed and runs no step after it", () => {
    const result = runWith({ failing: "eslint" })
    expect(result.code).toBe(1)
    expect(result.out).toBe(
      "[commit-stage] format: 1 file, 0.0 s, ok\n[commit-stage] lint: 1 file, 0.0 s, failed\n",
    )
    expect(result.err).toBe(
      'out;err;[commit-stage] stopped: "lint" failed. Fix what it printed, stage the fix, then run commit-stage again.\n',
    )
    expect(result.calls).toHaveLength(2)
  })

  it("refuses a budget that is not a whole number above zero, or is missing", () => {
    for (const argv of [["--budget-ms"], ["--budget-ms", "1.5"], ["--budget-ms", "-1"]]) {
      const result = runWith({ argv })
      expect(result.code).toBe(2)
      expect(result.err).toBe(
        `commit-stage: --budget-ms needs a whole number of milliseconds above zero.\n${USAGE}`,
      )
    }
    const later = runWith({ argv: ["--budget-ms", "5", "--other"] })
    expect(later.err).toBe(`commit-stage: unknown argument --other.\n${USAGE}`)
  })

  it("lists only the node_modules/.bin folders that exist, nearest first", () => {
    const nested = path.join(dir, "a", "b")
    const bins = [nested, dir].map((from) => path.join(from, "node_modules", ".bin"))
    for (const bin of bins) mkdirSync(bin, { recursive: true })
    expect(getBinDirectories(nested).filter((bin) => bin.startsWith(dir))).toEqual(bins)
    expect(getBinDirectories(path.parse(dir).root).filter((bin) => bin.startsWith(dir))).toEqual([])
  })
})

/** A tool that prints how it was called and exits with `code`. */
const getToolSource = (code: number): string =>
  `console.log(JSON.stringify([process.argv.slice(2), process.cwd(), process.env.IPC_MARK])); console.error("to stderr"); process.exitCode = ${String(code)}\n`

describe("commit-stage in a repository", { timeout: 120_000 }, () => {
  it("runs the package's own tools in the package, on the files that are staged and still exist", () => {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: dir,
        encoding: "utf8",
      })
    git("init", "-q")
    writeFileSync(path.join(dir, "gone.txt"), "x\n")
    git("add", "gone.txt")
    const tree = git("write-tree").trim()
    const parent = git("commit-tree", tree, "-m", "x").trim()
    git("update-ref", "HEAD", parent)
    git("rm", "-q", "--cached", "gone.txt")
    writeFileSync(path.join(dir, "été one.txt"), "x\n")
    writeFileSync(path.join(dir, "two.txt"), "x\n")
    writeFileSync(path.join(dir, "not-staged.txt"), "x\n")
    git("add", "été one.txt", "two.txt")
    mkdirSync(path.join(dir, "pkg", "scripts"), { recursive: true })
    writeFileSync(path.join(dir, "pkg", "scripts", "run-secretlint.mjs"), getToolSource(3))
    vi.stubEnv("IPC_MARK", "kept")

    const out: string[] = []
    const err: string[] = []
    const code = run({
      argv: [],
      cwd: dir,
      io: { writeOut: (text) => out.push(text), writeError: (text) => err.push(text) },
      hooks: { packageRoot: "pkg" },
    })
    expect(code).toBe(1)
    const [printed, ...rest] = err.join("").split("\n")
    const [args, cwd, mark] = JSON.parse(printed ?? "") as [string[], string, string]
    expect(args.slice(-3)).toEqual(["--", "two.txt", "été one.txt"])
    expect(realpathSync(cwd)).toBe(dir)
    expect(mark).toBe("kept")
    expect(rest).toEqual([
      "to stderr",
      '[commit-stage] stopped: "secrets" failed. Fix what it printed, stage the fix, then run commit-stage again.',
      "",
    ])
    expect(out.join("")).toMatch(/^\[commit-stage\] secrets: 2 files, \d+\.\d s, failed\n$/)
  })
})
