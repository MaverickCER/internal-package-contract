// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `release-files` writes every file that carries the version, in order, after `changeset version`; the template's
// `version` script runs it. A release run fails a package that has docs/skill.json but leaves AgentSkill off, since
// nothing else would compare its skill files with the release.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createOptionalChecks } from "../checks/optional.js"
import { releaseSteps, run } from "../scripts/release-files/run.mjs"
import { makeContext, makeResult } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const BIN = path.join(REPO_ROOT, "bin", "contract.mjs")
let dir: string
let out: string[]
let err: string[]
const IO = {
  writeOut: (text: string) => {
    out.push(text)
  },
  writeError: (text: string) => {
    err.push(text)
  },
}

beforeEach(() => {
  dir = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-release-files-"))
  out = []
  err = []
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const writePackage = (version: string) => {
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: "widget",
        version,
        license: "MIT",
        repository: { type: "git", url: "git+https://github.com/acme/widget.git" },
        author: { name: "Acme" },
      },
      null,
      2,
    )}\n`,
  )
}

describe("releaseSteps", () => {
  it("updates the baselines, then generates; skill and site only when their JSON exists", () => {
    expect(releaseSteps(dir)).toEqual(["update-baseline", "generate"])
    mkdirSync(path.join(dir, "docs"))
    expect(releaseSteps(dir)).toEqual(["update-baseline", "generate"])
    writeFileSync(path.join(dir, "docs", "skill.json"), "{}")
    writeFileSync(path.join(dir, "docs", "site.json"), "{}")
    expect(releaseSteps(dir)).toEqual(["update-baseline", "generate", "skill", "site"])
  })
})

describe("release-files", () => {
  it("runs each step with this package's CLI, in the package, with the environment passed in", () => {
    const spawn = vi.fn<(file: string, args: string[], options: object) => { status: number }>(
      () => ({ status: 0 }),
    )
    const env = { PATH: "/bin" }
    expect(
      run({ argv: [], cwd: dir, io: IO, seams: { bin: BIN, env, spawn: spawn as never } }),
    ).toBe(0)
    expect(spawn.mock.calls).toEqual([
      [process.execPath, [BIN, "update-baseline"], { cwd: dir, env, stdio: "inherit" }],
      [process.execPath, [BIN, "generate"], { cwd: dir, env, stdio: "inherit" }],
    ])
    expect(out.join("")).toBe(
      "[release-files] update-baseline\n[release-files] generate\n[release-files] every versioned file is current\n",
    )
  })

  it("stops at the first step that fails, naming it and what to do", () => {
    const spawn = vi.fn<(file: string, args: string[]) => { status: number }>((_file, args) => ({
      status: args[1] === "update-baseline" ? 1 : 0,
    }))
    expect(
      run({ argv: [], cwd: dir, io: IO, seams: { bin: BIN, env: {}, spawn: spawn as never } }),
    ).toBe(1)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(err.join("")).toBe(
      "[release-files] update-baseline failed (exit 1), so the steps after it did not run. Fix what it printed, then run `internal-package-contract release-files` again.\n",
    )
  })

  it("stops on a step that could not start", () => {
    const spawn = vi.fn(() => ({ status: null, error: new Error("spawn ENOENT") }))
    expect(
      run({ argv: [], cwd: dir, io: IO, seams: { bin: BIN, env: {}, spawn: spawn as never } }),
    ).toBe(1)
    expect(err.join("")).toContain("[release-files] update-baseline failed (spawn ENOENT)")
  })

  it("takes no argument", () => {
    const spawn = vi.fn()
    expect(
      run({
        argv: ["--check"],
        cwd: dir,
        io: IO,
        seams: { bin: BIN, env: {}, spawn: spawn as never },
      }),
    ).toBe(2)
    expect(spawn).not.toHaveBeenCalled()
    expect(err.join("")).toBe(
      "release-files: unknown argument --check.\nUsage: internal-package-contract release-files\n",
    )
  })

  it("turns a version bump that left a versioned file stale, which GeneratedRegions fails, into current files", () => {
    const env = { ...process.env }
    delete env["GIT_DIR"]
    const getCli = (...args: string[]) =>
      spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: "utf8" })
    writePackage("1.0.0")
    writeFileSync(path.join(dir, "CITATION.cff"), "")
    expect(getCli("generate").status).toBe(0)
    expect(readFileSync(path.join(dir, "CITATION.cff"), "utf8")).toContain('version: "1.0.0"')
    writePackage("1.1.0")
    expect(getCli("generate", "--check").status).toBe(1)
    expect(getCli("release-files").status).toBe(0)
    expect(getCli("generate", "--check").status).toBe(0)
    expect(readFileSync(path.join(dir, "CITATION.cff"), "utf8")).toContain('version: "1.1.0"')
  }, 120_000)
})

describe("AgentSkill in a release run", () => {
  const getSkillPackage = (checks?: string[]) => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "widget",
        ...(checks === undefined ? {} : { "internal-package-contract": { checks } }),
      }),
    )
    mkdirSync(path.join(dir, "docs"), { recursive: true })
    writeFileSync(path.join(dir, "docs", "skill.json"), "{}")
  }

  it("fails a package that has docs/skill.json and leaves the check off, naming how to turn it on", async () => {
    getSkillPackage()
    const checks = createOptionalChecks(dir, { IPC_RELEASE: "1" })
    expect(Object.keys(checks)).toEqual(["AgentSkill"])
    const result = await checks["AgentSkill"]?.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "AgentSkill: docs/skill.json is here but the check is off, so nothing compared the skill files with this release. Run `add check AgentSkill`, then `internal-package-contract skill`, and commit the result.",
    })
  })

  it("adds nothing outside a release run, or with no docs/skill.json", () => {
    getSkillPackage()
    expect(createOptionalChecks(dir, {})).toEqual({})
    expect(createOptionalChecks(dir)).toEqual({})
    rmSync(path.join(dir, "docs", "skill.json"))
    expect(createOptionalChecks(dir, { IPC_RELEASE: "1" })).toEqual({})
  })

  it("runs the real check when the package turned it on", () => {
    getSkillPackage(["AgentSkill"])
    const checks = createOptionalChecks(dir, { IPC_RELEASE: "1" })
    expect(checks["AgentSkill"]?.run).toEqual([
      "node",
      path.join(REPO_ROOT, "scripts", "check-agent-skill.mjs"),
    ])
  })
})

describe("the version scripts", () => {
  it("end with release-files, in the template and in this repository", () => {
    const getScript = (file: string) =>
      (
        JSON.parse(readFileSync(path.join(REPO_ROOT, file), "utf8")) as {
          scripts: Record<string, string>
        }
      ).scripts["version"]
    expect(getScript("template/package/package.json")).toBe(
      "changeset version && npm install --package-lock-only --ignore-scripts && npm run build && internal-package-contract release-files",
    )
    expect(getScript("package.json")).toBe(
      "changeset version && npm install --package-lock-only --ignore-scripts && node bin/contract.mjs release-files",
    )
  })
})
