import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { writeBaselineFiles } from "../scripts/api-contract/baseline-store.js"
import {
  WORKSPACES_REPORT,
  getChildArguments,
  runWorkspaces,
  getWorkspaceRequest,
} from "../scripts/contract-workspaces.mjs"
import { REPOSITORY_CHECKS } from "../scripts/workspaces.mjs"
import { run as init } from "../scripts/init/run.mjs"

const FIXTURE = path.join(import.meta.dirname, "fixtures", "monorepo")
const AVAILABLE = [
  "Lint",
  "Tests",
  "Mutation",
  "GitHooks",
  "Commits",
  "BranchProtection",
  "ManagedFiles",
]

let root: string
let calls: { cwd: string; args: readonly string[]; json: boolean }[]
let written: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-monorepo-"))
  cpSync(FIXTURE, root, { recursive: true })
  calls = []
  written = ""
  process.exitCode = undefined
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  process.exitCode = undefined
})

const OUT = { write: (text: string) => (written += text) }
/** A contract process that fails the folders named, and leaves a report where the real one does. */
const getSpawner =
  (failing: string[] = []) =>
  (input: { cwd: string; args: readonly string[]; env: NodeJS.ProcessEnv; json: boolean }) => {
    calls.push({ cwd: input.cwd, args: input.args, json: input.json })
    mkdirSync(path.join(input.cwd, "reports", "contract"), { recursive: true })
    const passed = !failing.includes(
      path.relative(root, input.cwd).split(path.sep).join("/") || ".",
    )
    writeFileSync(
      path.join(input.cwd, "reports", "contract", "report.json"),
      JSON.stringify({ passed, checks: [] }),
    )
    return passed ? 0 : 1
  }
const run = (argv: string[], extra: Partial<Parameters<typeof runWorkspaces>[0]> = {}) =>
  runWorkspaces({
    root,
    argv,
    env: {},
    available: AVAILABLE,
    out: OUT,
    spawn: getSpawner(),
    ...extra,
  })
const getMerged = () => JSON.parse(readFileSync(path.join(root, WORKSPACES_REPORT), "utf8"))
const getRel = (cwd: string) => path.relative(root, cwd).split(path.sep).join("/") || "."

describe("getWorkspaceRequest()", () => {
  it("reads --workspaces, and --workspace in both value forms", () => {
    expect(getWorkspaceRequest(["--json"])).toBeUndefined()
    expect(getWorkspaceRequest(["--workspaces"])).toEqual({ mode: "all" })
    expect(getWorkspaceRequest(["--workspace", "@fixture/alpha"])).toEqual({
      mode: "one",
      name: "@fixture/alpha",
    })
    expect(getWorkspaceRequest(["--workspace=packages/beta"])).toEqual({
      mode: "one",
      name: "packages/beta",
    })
  })

  it("refuses both flags together, and a --workspace without a name", () => {
    expect(() => getWorkspaceRequest(["--workspaces", "--workspace", "a"])).toThrow(
      "--workspaces and --workspace contradict each other. Give one of them.",
    )
    expect(() => getWorkspaceRequest(["--workspace"])).toThrow(
      "--workspace needs a package name or folder. Name one, such as --workspace core.",
    )
    expect(() => getWorkspaceRequest(["--workspace", "--json"])).toThrow("--workspace needs")
  })
})

describe("getChildArguments()", () => {
  it("drops the workspace, check-selection and json flags, keeps the rest and names the checks", () => {
    expect(
      getChildArguments(
        [
          "--workspaces",
          "--skip",
          "Mutation",
          "--only=Lint",
          "--json",
          "--scope",
          "affected",
          "--strict",
        ],
        ["Lint", "Tests"],
      ),
    ).toEqual(["--scope", "affected", "--strict", "--checks", "Lint,Tests"])
    expect(getChildArguments(["--workspace=a", "--checks", "Lint"], ["Tests"])).toEqual([
      "--checks",
      "Tests",
    ])
  })
})

describe("what a run prints and refuses, exactly", () => {
  const PACKAGE_ONLY = ["--workspaces", "--checks", "Lint"]
  const getUsageError = (argv: string[]) => {
    try {
      run(argv)
    } catch (error) {
      return { ...(error as object), message: (error as Error).message }
    }
    return undefined
  }

  it("marks a refusal as a usage error, so it is told in one line", () => {
    expect(getUsageError([])).toEqual({
      usage: true,
      message: "Give --workspaces or --workspace <name>.",
    })
  })

  it("names every repository check a package's run was asked for", () => {
    expect(
      getUsageError(["--workspace", "@fixture/alpha", "--checks", "GitHooks,Commits"]),
    ).toEqual({
      usage: true,
      message:
        "--workspace runs a package's own checks, and GitHooks, Commits are repository checks that run once at the root. Run them without --workspace.",
    })
  })

  it("prints each step, then every package, the root and the verdict", () => {
    run(["--workspaces"])
    expect(written).toBe(
      [
        "[contract] repository checks at the root: GitHooks, Commits, BranchProtection, ManagedFiles",
        "",
        "[contract] workspace @fixture/alpha (packages/alpha)",
        "",
        "[contract] workspace @fixture/beta (packages/beta)",
        "",
        "Workspaces",
        "",
        "[PASS] @fixture/alpha (packages/alpha) packages/alpha/reports/contract/report.json",
        "[PASS] @fixture/beta (packages/beta) packages/beta/reports/contract/report.json",
        "[PASS] repository checks at the root",
        "Report: reports/contract/workspaces.json",
        "",
        "PASS",
        "",
      ].join("\n"),
    )
  })

  it("prints a skipped package, a package that left no report and a failed root", () => {
    run(["--workspaces", "--scope", "affected"], {
      changed: () => ["packages/beta/src/index.ts"],
      spawn: () => 1,
    })
    expect(written.slice(written.indexOf("Workspaces"))).toBe(
      [
        "Workspaces",
        "",
        "[SKIPPED] @fixture/alpha (packages/alpha)",
        "[FAIL] @fixture/beta (packages/beta)",
        "[FAIL] repository checks at the root",
        "Report: reports/contract/workspaces.json",
        "",
        "FAIL",
        "",
      ].join("\n"),
    )
  })

  it("says nothing of the root when it did not run, and passes on the packages alone", () => {
    expect(run(PACKAGE_ONLY)).toEqual({ passed: true })
    expect(written).not.toContain("root")
  })

  it("prints the one package it runs", () => {
    run(["--workspace", "@fixture/beta"])
    expect(written).toBe("[contract] workspace @fixture/beta (packages/beta)\n")
  })

  it("starts no package when only repository checks are selected", () => {
    run(["--workspaces", "--checks", "GitHooks"])
    expect(calls.map((c) => getRel(c.cwd))).toEqual(["."])
  })

  it("returns the verdict with --json too", () => {
    expect(run(["--workspaces", "--json"])).toEqual({ passed: true })
  })

  it("adds the packages to a root report already there, which passes only if both do", () => {
    const file = path.join(root, "reports", "contract", "report.json")
    mkdirSync(path.dirname(file), { recursive: true })
    for (const passed of [true, false]) {
      writeFileSync(file, JSON.stringify({ passed, checks: [] }))
      run(PACKAGE_ONLY)
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
        passed,
        workspaces: [{ name: "@fixture/alpha" }, { name: "@fixture/beta" }],
      })
    }
  })
})

describe("runWorkspaces() --workspace", () => {
  it("runs one package by name in its own folder, without the repository checks", () => {
    const result = run(["--workspace", "@fixture/beta"])
    expect(result).toEqual({ passed: true })
    expect(calls.map((c) => getRel(c.cwd))).toEqual([path.join("packages", "beta")])
    const checks = calls[0]?.args.at(-1)?.split(",") ?? []
    expect(checks).toEqual(["Lint", "Tests", "Mutation"])
    for (const id of REPOSITORY_CHECKS) expect(checks).not.toContain(id)
    expect(process.exitCode).toBe(0)
  })

  it("accepts a folder, and fails the exit code when the package fails", () => {
    const result = run(["--workspace=packages/alpha"], { spawn: getSpawner(["packages/alpha"]) })
    expect(result).toEqual({ passed: false })
    expect(process.exitCode).toBe(1)
  })

  it("fails an unknown name listing the valid ones, before anything runs", () => {
    expect(() => run(["--workspace", "gamma"])).toThrow(
      'No workspace package is called "gamma". Name one of: @fixture/alpha (packages/alpha), @fixture/beta (packages/beta).',
    )
    expect(calls).toEqual([])
  })

  it("refuses a selection of repository checks only, saying where they run", () => {
    expect(() => run(["--workspace", "@fixture/alpha", "--checks", "GitHooks"])).toThrow(
      "--workspace runs a package's own checks, and GitHooks is a repository check that runs once at the root. Run it without --workspace.",
    )
  })
})

describe("runWorkspaces() --workspaces", () => {
  it("runs the repository checks once at the root, then each package, and merges the reports", () => {
    const result = run(["--workspaces"])
    expect(result).toEqual({ passed: true })
    expect(calls.map((c) => [getRel(c.cwd), c.args.at(-1)])).toEqual([
      [".", "GitHooks,Commits,BranchProtection,ManagedFiles"],
      [path.join("packages", "alpha"), "Lint,Tests,Mutation"],
      [path.join("packages", "beta"), "Lint,Tests,Mutation"],
    ])
    const report = getMerged()
    expect(report).toMatchObject({
      schemaVersion: 1,
      passed: true,
      root: { ran: true, passed: true, report: "reports/contract/report.json" },
    })
    expect(report.workspaces).toEqual([
      {
        name: "@fixture/alpha",
        dir: "packages/alpha",
        ran: true,
        passed: true,
        exitCode: 0,
        report: "packages/alpha/reports/contract/report.json",
      },
      {
        name: "@fixture/beta",
        dir: "packages/beta",
        ran: true,
        passed: true,
        exitCode: 0,
        report: "packages/beta/reports/contract/report.json",
      },
    ])
    const rootReport = JSON.parse(
      readFileSync(path.join(root, "reports", "contract", "report.json"), "utf8"),
    )
    expect(rootReport.workspaces).toHaveLength(2)
    expect(written).toContain("[PASS] @fixture/alpha (packages/alpha)")
    expect(written.trimEnd().endsWith("PASS")).toBe(true)
    expect(process.exitCode).toBe(0)
  })

  it("fails overall when one package fails, and still runs the others", () => {
    const result = run(["--workspaces"], { spawn: getSpawner(["packages/alpha"]) })
    expect(result).toEqual({ passed: false })
    expect(calls).toHaveLength(3)
    expect(getMerged().passed).toBe(false)
    expect(
      JSON.parse(readFileSync(path.join(root, "reports", "contract", "report.json"), "utf8"))
        .passed,
    ).toBe(false)
    expect(written).toContain("[FAIL] @fixture/alpha")
    expect(process.exitCode).toBe(1)
  })

  it("fails overall when the root's repository checks fail", () => {
    expect(run(["--workspaces"], { spawn: getSpawner(["."]) })).toEqual({ passed: false })
    expect(getMerged().root).toMatchObject({ ran: true, passed: false })
  })

  it("leaves the repository checks out of every package, and the package checks out of the root", () => {
    run(["--workspaces", "--checks", "Lint,Commits"])
    expect(calls.map((c) => [getRel(c.cwd), c.args.at(-1)])).toEqual([
      [".", "Commits"],
      [path.join("packages", "alpha"), "Lint"],
      [path.join("packages", "beta"), "Lint"],
    ])
  })

  it("runs no root process when only package checks are selected, and writes the merged report alone", () => {
    run(["--workspaces", "--skip", "GitHooks,Commits,BranchProtection,ManagedFiles"])
    expect(calls.map((c) => getRel(c.cwd))).toEqual([
      path.join("packages", "alpha"),
      path.join("packages", "beta"),
    ])
    expect(getMerged().root).toEqual({ ran: false, passed: true })
    expect(existsSync(path.join(root, "reports", "contract", "report.json"))).toBe(false)
  })

  it("prints one JSON document on stdout, and sends the children's output elsewhere", () => {
    run(["--workspaces", "--json"])
    expect(JSON.parse(written)).toMatchObject({ passed: true })
    expect(calls.every((c) => c.json)).toBe(true)
    expect(calls.every((c) => !c.args.includes("--json"))).toBe(true)
  })

  it("passes the scope flags on to every package", () => {
    run(["--workspaces", "--scope", "full", "--strict"])
    for (const call of calls) expect(call.args).toContain("--strict")
  })

  it("refuses a root that declares no workspaces, saying how to declare them", () => {
    writeFileSync(path.join(root, "package.json"), '{ "name": "single" }')
    expect(() => run(["--workspaces"])).toThrow(
      'This directory declares no workspace packages. Add "workspaces": ["packages/*"] to package.json',
    )
  })
})

describe("runWorkspaces() --scope affected", () => {
  const affected = ["--workspaces", "--scope", "affected"]

  it("runs the package a changed file belongs to and the packages that depend on it", () => {
    run(affected, { changed: () => ["packages/alpha/src/index.ts"] })
    expect(calls.map((c) => getRel(c.cwd))).toEqual([
      ".",
      path.join("packages", "alpha"),
      path.join("packages", "beta"),
    ])
    expect(getMerged().workspaces.map((w: { ran: boolean }) => w.ran)).toEqual([true, true])
  })

  it("skips a package nothing changed reaches, and says so in the report", () => {
    run(affected, { changed: () => ["packages/beta/src/index.ts"] })
    expect(calls.map((c) => getRel(c.cwd))).toEqual([".", path.join("packages", "beta")])
    expect(getMerged().workspaces[0]).toMatchObject({
      name: "@fixture/alpha",
      ran: false,
      passed: true,
      reason: "no changed file affects it",
    })
    expect(getMerged().scope).toBe("affected scope")
  })

  it("runs every package when a changed file is outside them all, or git cannot say", () => {
    run(affected, { changed: () => ["README.md", "packages/beta/x.ts"] })
    expect(calls).toHaveLength(3)
    expect(getMerged().scope).toBe("README.md belongs to no package, so every package runs")
    calls = []
    run(affected, { changed: () => undefined })
    expect(calls).toHaveLength(3)
    expect(getMerged().scope).toBe("git could not say what changed")
  })

  it("runs every package under a full scope, without asking what changed", () => {
    run(["--workspaces"], {
      changed: () => {
        throw new Error("must not be asked")
      },
    })
    expect(calls).toHaveLength(3)
    expect(getMerged().scope).toBe("full scope")
  })

  it("takes a full scope from the flag without asking what changed", () => {
    run(["--workspaces", "--scope", "full"], {
      changed: () => {
        throw new Error("must not be asked")
      },
    })
    expect(getMerged().scope).toBe("full scope")
  })

  it("takes the scope from REPO_CONTRACT_SCOPE when no flag gives one", () => {
    run(["--workspaces"], {
      env: { REPO_CONTRACT_SCOPE: "affected" },
      changed: () => ["packages/beta/src/index.ts"],
    })
    expect(getMerged().scope).toBe("affected scope")
  })

  it("refuses a misused --scope", () => {
    expect(() => run(["--workspaces", "--scope", "everything"])).toThrow()
  })
})

describe("per-package baselines", () => {
  it("lives in each package's own .repo-contract, because a package's run is rooted in its folder", async () => {
    run(["--workspaces"])
    const folders = calls.map((c) => c.cwd).filter((cwd) => cwd !== root)
    expect(folders).toHaveLength(2)
    for (const folder of folders) {
      await writeBaselineFiles(folder, "index", {
        apiJsonText: "{}",
        dtsText: "export {}\n",
        packageName: path.basename(folder),
        packageVersion: "1.0.0",
        apiExtractorVersion: "7.0.0",
        apiJsonSchemaVersion: 1011,
      })
    }
    for (const name of ["alpha", "beta"]) {
      const meta = path.join(
        root,
        "packages",
        name,
        ".repo-contract",
        "api-contract",
        "index",
        "baseline.meta.json",
      )
      expect(JSON.parse(readFileSync(meta, "utf8")).packageName).toBe(name)
    }
    expect(existsSync(path.join(root, ".repo-contract"))).toBe(false)
  })
})

describe("init at a workspace root", () => {
  const getIo = () => {
    const seen = { out: "", err: "" }
    return {
      seen,
      io: { writeOut: (t: string) => (seen.out += t), writeError: (t: string) => (seen.err += t) },
    }
  }

  it("says what to do instead of treating the root as one package", () => {
    const { seen, io: sink } = getIo()
    const code = init({ argv: [], cwd: root, io: sink, hooks: { packageRoot: root } })
    expect(code).toBe(1)
    expect(seen.err).toContain("this directory is a workspace root with 2 packages")
    expect(seen.err).toContain("packages/alpha, packages/beta")
    expect(seen.err).toContain("inside each package folder")
    expect(seen.err).toContain("--workspaces")
    expect(seen.err).toContain("init --root")
  })

  it("reports a broken declaration instead of crashing", () => {
    writeFileSync(path.join(root, "package.json"), '{ "workspaces": "nope" }')
    const { seen, io: sink } = getIo()
    expect(init({ argv: [], cwd: root, io: sink, hooks: { packageRoot: root } })).toBe(1)
    expect(seen.err).toContain('package.json "workspaces" must be a list')
  })
})
