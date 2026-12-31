import { execFileSync, execSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { execFile } from "node:child_process"
import { afterAll, describe, expect, it } from "vitest"
import config from "../vitest.config.ts"
import {
  assertScratchDir,
  getGitCallProblem,
  installGitWriteGuard,
  REPOSITORY_ROOT,
} from "./git-write-guard.ts"

// What the setup file left in NODE_OPTIONS, read before this file installs the guard itself.
const NODE_OPTIONS_AT_LOAD = process.env["NODE_OPTIONS"] ?? ""
// The setup file installs the guard before this file loads; installing it again here changes nothing then. If the
// setup file is ever missing, the first tests below fail and the rest still never run git unguarded.
installGitWriteGuard()

const ROOT = REPOSITORY_ROOT
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), "git-write-guard-"))
const REFUSED = /Refused by test\/git-write-guard\.ts/

afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }))

describe("the git write guard is loaded", () => {
  it("is a vitest setup file, so it runs before every test file", () => {
    expect(config.test?.setupFiles).toContain("./test/setup-git-write-guard.ts")
  })

  it("passes itself to child Node processes through NODE_OPTIONS", () => {
    expect(NODE_OPTIONS_AT_LOAD).toContain("setup-git-write-guard-child.mjs")
  })
})

describe("assertScratchDir", () => {
  it("accepts a folder under the temporary folder", () => {
    expect(() => assertScratchDir(SCRATCH)).not.toThrow()
  })

  it.each([
    ["the repository root", ROOT],
    ["a folder inside the repository", path.join(ROOT, "test")],
    ["a folder holding the repository", path.dirname(ROOT)],
    ["an empty path", ""],
    ["a folder outside the temporary folder", "/usr"],
  ])("refuses %s", (_label, dir) => {
    expect(() => assertScratchDir(dir)).toThrow(/Not a scratch folder/)
  })
})

// The writes aimed at this repository are `git init`: if the guard ever fails to refuse one, re-initializing an
// existing repository changes nothing and runs no hook, where a commit would record whatever is staged.
describe("git commands outside a scratch folder", () => {
  it("refuses a writing command run in the repository", () => {
    expect(() => spawnSync("git", ["init"], { cwd: ROOT })).toThrow(REFUSED)
  })

  it("refuses a writing command aimed at the repository with -C", () => {
    expect(() => execFileSync("git", ["-C", ROOT, "init"], { cwd: SCRATCH })).toThrow(REFUSED)
  })

  it("reads past git's global options to the subcommand", () => {
    expect(() => spawnSync("git", ["-c", "a=b", "init"], { cwd: ROOT })).toThrow(REFUSED)
    expect(() => spawnSync("git", ["--no-pager", "-c", "a=b", "init"], { cwd: ROOT })).toThrow(
      REFUSED,
    )
  })

  it("refuses --git-dir and --work-tree that name the repository", () => {
    expect(() =>
      spawnSync("git", [`--git-dir=${path.join(ROOT, ".git")}`, "update-ref", "HEAD", "x"], {
        cwd: SCRATCH,
      }),
    ).toThrow(/uses the repository/)
    expect(() => spawnSync("git", ["--work-tree", ROOT, "add", "."], { cwd: SCRATCH })).toThrow(
      /uses the work tree/,
    )
  })

  it("refuses GIT_DIR and GIT_WORK_TREE that name the repository", () => {
    const env = { ...process.env, GIT_DIR: path.join(ROOT, ".git") }
    expect(() => spawnSync("git", ["init"], { cwd: SCRATCH, env })).toThrow(/uses the repository/)
    const tree = { ...process.env, GIT_WORK_TREE: ROOT }
    expect(() => spawnSync("git", ["add", "."], { cwd: SCRATCH, env: tree })).toThrow(
      /uses the work tree/,
    )
  })

  it("refuses a subcommand it does not know and an option it does not know", () => {
    expect(() => spawnSync("git", ["some-new-writer"], { cwd: ROOT })).toThrow(REFUSED)
    expect(() => spawnSync("git", ["--some-new-option", "status"], { cwd: ROOT })).toThrow(REFUSED)
  })

  it("refuses the writing forms of commands that also read", () => {
    expect(() => spawnSync("git", ["config", "core.hooksPath", "x"], { cwd: ROOT })).toThrow(
      REFUSED,
    )
    expect(() => spawnSync("git", ["remote", "add", "x", "y"], { cwd: ROOT })).toThrow(REFUSED)
    expect(() => spawnSync("git", ["symbolic-ref", "HEAD", "refs/heads/x"], { cwd: ROOT })).toThrow(
      REFUSED,
    )
    expect(() => spawnSync("git", ["hash-object", "-w", "x"], { cwd: ROOT })).toThrow(REFUSED)
  })

  it("refuses init and clone into a folder that is not scratch, wherever they run", () => {
    expect(() => spawnSync("git", ["init", path.join(ROOT, "nested")], { cwd: SCRATCH })).toThrow(
      /writes/,
    )
    expect(() =>
      spawnSync("git", ["clone", SCRATCH, path.join(ROOT, "copy")], { cwd: SCRATCH }),
    ).toThrow(/writes/)
  })

  it("refuses config --global unless HOME is scratch", () => {
    const env = { ...process.env, HOME: ROOT }
    expect(() =>
      spawnSync("git", ["config", "--global", "a.b", "c"], { cwd: SCRATCH, env }),
    ).toThrow(/writes/)
    expect(
      getGitCallProblem(["config", "--global", "a.b", "c"], SCRATCH, { HOME: SCRATCH }),
    ).toBeUndefined()
  })

  it("refuses the promisified execFile too", async () => {
    await expect(promisify(execFile)("git", ["init"], { cwd: ROOT })).rejects.toThrow(REFUSED)
  })

  it("refuses a shell string that runs git outside a scratch folder unless it plainly reads", () => {
    expect(() => execSync("git init", { cwd: ROOT })).toThrow(REFUSED)
    expect(() => execSync("echo x && git init", { cwd: ROOT })).toThrow(REFUSED)
    expect(() => spawnSync("bash", ["-c", "git init"], { cwd: ROOT })).toThrow(REFUSED)
    expect(() => execSync("cd /somewhere/else && git init", { cwd: SCRATCH })).toThrow(
      /changes git's folder/,
    )
    expect(() => spawnSync("git init", { cwd: ROOT, shell: true })).toThrow(REFUSED)
    expect(() => execSync("command -v git >/dev/null && git init", { cwd: ROOT })).toThrow(REFUSED)
  })

  it("lets a shell look git up without running it", () => {
    for (const lookup of ["command -v git", "which git", "type git", "hash git"])
      expect(() => spawnSync(lookup, { cwd: ROOT, shell: true, stdio: "ignore" })).not.toThrow()
  })

  it("refuses a writing git command in a child Node process", () => {
    const script = `require("node:child_process").spawnSync("git", ["init"], { cwd: ${JSON.stringify(ROOT)} })`
    const child = spawnSync(process.execPath, ["-e", script], { cwd: SCRATCH, encoding: "utf8" })
    expect(child.status).toBe(1)
    expect(child.stderr).toMatch(REFUSED)
  })

  it.each([
    ["an empty env", {}],
    ["NODE_OPTIONS deleted", { ...process.env, NODE_OPTIONS: undefined }],
    ["NODE_OPTIONS emptied", { ...process.env, NODE_OPTIONS: "" }],
  ])("passes the guard to a child started with %s", (_label, env) => {
    const git = `require("node:child_process").spawnSync("git", ["init"], { cwd: ${JSON.stringify(ROOT)} })`
    const child = spawnSync(process.execPath, ["-e", git], { cwd: SCRATCH, encoding: "utf8", env })
    expect(child.stderr).toMatch(REFUSED)
    const write = `require("node:fs").writeFileSync(${JSON.stringify(path.join(ROOT, ".git", "guard-probe"))}, "x")`
    const writer = spawnSync(process.execPath, ["-e", write], {
      cwd: SCRATCH,
      encoding: "utf8",
      env,
    })
    expect(writer.stderr).toMatch(REFUSED)
  })

  it("passes the guard on to a grandchild", () => {
    const git = `require("node:child_process").spawnSync("git", ["init"], { cwd: ${JSON.stringify(ROOT)} })`
    const middle = `const r = require("node:child_process").spawnSync(process.execPath, ["-e", ${JSON.stringify(git)}], { encoding: "utf8", env: {} }); process.stderr.write(r.stderr); process.exit(r.status ?? 9)`
    const child = spawnSync(process.execPath, ["-e", middle], {
      cwd: SCRATCH,
      encoding: "utf8",
      env: {},
    })
    expect(child.status).toBe(1)
    expect(child.stderr).toMatch(REFUSED)
  })
})

describe("writes to a .git folder outside a scratch folder", () => {
  it("refuses them, sync and async", async () => {
    expect(() => writeFileSync(path.join(ROOT, ".git", "guard-probe"), "x")).toThrow(REFUSED)
    expect(() => mkdirSync(path.join(ROOT, ".git", "guard-probe"))).toThrow(REFUSED)
    expect(() => writeFileSync(path.join(ROOT, "nested", ".git"), "x")).toThrow(REFUSED)
    await expect(async () =>
      writeFile(path.join(ROOT, ".git", "guard-probe"), "x"),
    ).rejects.toThrow(REFUSED)
  })
})

describe("what the guard lets through", () => {
  it("runs a read in the repository", () => {
    expect(() =>
      spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT }),
    ).not.toThrow()
    expect(() => spawnSync("git", ["-C", ROOT, "config", "--get", "core.hooksPath"])).not.toThrow()
    expect(() =>
      spawnSync("git ls-files -z", { cwd: ROOT, shell: true, stdio: "ignore" }),
    ).not.toThrow()
  })

  it("runs a real repository's writes in a scratch folder", () => {
    const dir = path.join(SCRATCH, "repo")
    mkdirSync(dir)
    const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" })
    // This fixture repository's hooks come from an empty folder, so no global hook runs inside the test, not even
    // the one `git init` runs while it creates HEAD.
    const hooks = path.join(SCRATCH, "no-hooks")
    mkdirSync(hooks)
    run("-c", `core.hooksPath=${hooks}`, "init", "-q")
    run("config", "core.hooksPath", hooks)
    run("config", "user.email", "test@example.invalid")
    run("config", "user.name", "Test")
    writeFileSync(path.join(dir, "a.txt"), "a")
    writeFileSync(path.join(dir, ".git", "description"), "scratch")
    run("add", "a.txt")
    run("commit", "-q", "-m", "first")
    expect(run("rev-parse", "--verify", "HEAD").trim()).toMatch(/^[0-9a-f]{40}$/)
    expect(run("config", "--get", "core.hooksPath").trim()).toBe(hooks)
  })
})
