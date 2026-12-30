import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  BUDGET_MS,
  getBinDirectories,
  run,
  getSecretScanArguments,
  getStepsFor,
} from "../scripts/commit-stage/run.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-commit-stage-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

type Exec = (
  command: string,
  args: string[],
  cwd: string,
) => { status: number | null; stdout: string; stderr: string }
const getHarness = (options: {
  staged: string[]
  exec?: Exec
  /** how long each tool call takes on the fake clock, in milliseconds */
  step?: number
}) => {
  const out: string[] = []
  const err: string[] = []
  const calls: string[][] = []
  let clock = 0
  const exec: Exec =
    options.exec ??
    ((command, args) => {
      calls.push([command, ...args])
      clock += options.step ?? 100
      return { status: 0, stdout: "", stderr: "" }
    })
  return {
    out,
    err,
    calls,
    io: {
      writeOut: (text: string) => out.push(text),
      writeError: (text: string) => err.push(text),
    },
    hooks: { packageRoot: "/pkg", staged: () => options.staged, exec, getNow: () => clock },
  }
}

describe("commit-stage", () => {
  it("has a ten-second budget", () => {
    expect(BUDGET_MS).toBe(10_000)
  })

  it("sends each tool only the staged files it reads, and times each step", () => {
    const h = getHarness({ staged: ["src/a.ts", "README.md", "image.png"] })
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(0)
    expect(h.calls.map((call) => call.slice(0, 2))).toEqual([
      ["prettier", "--check"],
      ["eslint", "--no-warn-ignored"],
      ["node", path.join("/pkg", "scripts", "run-secretlint.mjs")],
    ])
    expect(h.calls[0]).toEqual(["prettier", "--check", "src/a.ts", "README.md"])
    expect(h.calls[1]).toEqual(["eslint", "--no-warn-ignored", "src/a.ts"])
    expect(h.calls[2]?.slice(-3)).toEqual(["src/a.ts", "README.md", "image.png"])
    expect(h.out.join("")).toContain("[commit-stage] format: 2 files, 0.1 s, ok")
    expect(h.out.join("")).toContain("[commit-stage] lint: 1 file, 0.1 s, ok")
    expect(h.out.join("")).toContain("[commit-stage] 0.3 s of the 10.0 s budget.")
  })

  it("skips a step with no file for it", () => {
    const h = getHarness({ staged: ["notes.txt"] })
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(0)
    expect(h.calls.map((call) => call[0])).toEqual(["node"])
  })

  it("says nothing is staged and succeeds", () => {
    const h = getHarness({ staged: [] })
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(0)
    expect(h.calls).toEqual([])
    expect(h.out.join("")).toContain("nothing is staged")
  })

  it("stops at the first failing step and says what to do", () => {
    const h = getHarness({
      staged: ["a.ts"],
      exec: (command) =>
        command === "eslint"
          ? { status: 1, stdout: "a.ts: error\n", stderr: "" }
          : { status: 0, stdout: "", stderr: "" },
    })
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
    expect(h.err.join("")).toContain("a.ts: error")
    expect(h.err.join("")).toContain('"lint" failed. Fix what it printed, stage the fix')
    expect(h.out.join("")).not.toContain("secrets")
  })

  it("fails over the budget, naming the slowest step", () => {
    const h = getHarness({ staged: ["a.ts"], step: 4_000 })
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
    expect(h.err.join("")).toContain("over budget: 12.0 s against 10.0 s")
    expect(h.err.join("")).toContain("Commit fewer files at once")
  })

  it("takes the budget from --budget-ms", () => {
    const slow = getHarness({ staged: ["a.ts"], step: 4_000 })
    expect(run({ argv: ["--budget-ms", "20000"], cwd: dir, io: slow.io, hooks: slow.hooks })).toBe(
      0,
    )
    const bad = getHarness({ staged: ["a.ts"] })
    expect(run({ argv: ["--budget-ms", "0"], cwd: dir, io: bad.io, hooks: bad.hooks })).toBe(2)
    expect(run({ argv: ["--nope"], cwd: dir, io: bad.io, hooks: bad.hooks })).toBe(2)
    expect(bad.err.join("")).toContain("unknown argument --nope")
  })
})

describe("what commit-stage reads", () => {
  it("scans for secrets as SecuritySecrets does, with the package's own config when it has one", () => {
    const script = path.join("/pkg", "scripts", "run-secretlint.mjs")
    expect(getSecretScanArguments(dir, "/pkg")).toEqual([script, "--"])
    writeFileSync(path.join(dir, ".secretlintrc.json"), "{}")
    expect(getSecretScanArguments(dir, "/pkg")).toEqual([
      script,
      "--secretlintrc",
      path.join(dir, ".secretlintrc.json"),
      "--",
    ])
  })

  it("lists the three steps in order", () => {
    expect(getStepsFor(dir, "/pkg").map((step) => step.name)).toEqual(["format", "lint", "secrets"])
  })

  it("finds every node_modules/.bin above the package", () => {
    const nested = path.join(dir, "a", "b")
    mkdirSync(path.join(dir, "node_modules", ".bin"), { recursive: true })
    mkdirSync(path.join(nested, "node_modules", ".bin"), { recursive: true })
    const found = getBinDirectories(nested)
    expect(found[0]).toBe(path.join(nested, "node_modules", ".bin"))
    expect(found).toContain(path.join(dir, "node_modules", ".bin"))
  })
})
