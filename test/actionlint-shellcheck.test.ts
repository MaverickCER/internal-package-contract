// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// actionlint lints the shell in `run:` steps only when it finds shellcheck, and skips that lint without a word when it
// does not. So the GithubActions check finds shellcheck itself and hands actionlint its path; with none, it fails and
// names the fix. The one way to run without shell lint is the named opt-out, which prints a line and is recorded in
// the result.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildActionlintEnv, createGithubActionsCheck } from "../checks/github-actions.js"
import { runActionlint } from "../scripts/actionlint/run.mjs"
import {
  SHELLCHECK_INSTALL,
  SHELLCHECK_SETTING,
  readShellcheckSetting,
  resolveShellcheck,
} from "../scripts/actionlint/shellcheck.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

let dir: string

// The search follows the platform it is told: on a Windows host, PATH holds drive letters, so the tests that read the
// real file system tell it the host's own platform.
const HOST = process.platform === "win32" ? "win32" : "linux"
const SC = HOST === "win32" ? "shellcheck.EXE" : "shellcheck"
const SEP = HOST === "win32" ? ";" : ":"

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-shellcheck-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

/** An executable file named `name` in a new folder under the test's temp dir; returns the folder. */
function getBinFolder(name: string, sub = "bin"): string {
  const folder = path.join(dir, sub)
  mkdirSync(folder, { recursive: true })
  writeFileSync(path.join(folder, name), "#!/bin/sh\nexit 0\n")
  chmodSync(path.join(folder, name), 0o755)
  return folder
}

describe("resolveShellcheck", () => {
  it("finds shellcheck on PATH and hands actionlint its full path", () => {
    const bin = getBinFolder(SC)
    const found = resolveShellcheck({
      setting: undefined,
      env: { PATH: [path.join(dir, "empty"), "", bin].join(SEP) },
      cwd: dir,
      platform: HOST,
    })
    expect(found).toEqual({ ok: true, flag: `-shellcheck=${path.join(bin, SC)}`, skipped: false })
  })

  it.skipIf(process.platform === "win32")(
    "does not take a file the system cannot run as found",
    () => {
      const bin = getBinFolder("shellcheck")
      chmodSync(path.join(bin, "shellcheck"), 0o644)
      const found = resolveShellcheck({
        setting: undefined,
        env: { PATH: bin },
        cwd: dir,
        platform: "linux",
      })
      expect(found.ok).toBe(false)
    },
  )

  it("passes over an empty PATH entry, which would mean the package's own folder", () => {
    getBinFolder(SC, ".")
    const found = resolveShellcheck({
      setting: undefined,
      env: { PATH: `${SEP}${path.join(dir, "empty")}${SEP}` },
      cwd: dir,
      platform: HOST,
    })
    expect(found).toMatchObject({ ok: false, code: "no-shellcheck" })
  })

  it("on Windows, takes any file as runnable, since it has no execute bit", () => {
    const bin = getBinFolder("shellcheck.EXE")
    chmodSync(path.join(bin, "shellcheck.EXE"), 0o644)
    const setting = path.join(bin, "shellcheck.EXE")
    expect(resolveShellcheck({ setting, env: {}, cwd: dir, platform: "win32" })).toEqual({
      ok: true,
      flag: `-shellcheck=${setting}`,
      skipped: false,
    })
  })

  it("on Windows, looks only for the extensions PATHEXT names, and never for none", () => {
    getBinFolder("shellcheck")
    const bin = getBinFolder("shellcheck.CMD")
    const getFound = (extensions: string) =>
      resolveShellcheck({
        setting: undefined,
        env: { PATH: bin, PATHEXT: extensions },
        cwd: dir,
        platform: "win32",
      })
    expect(getFound(";.EXE;")).toMatchObject({ ok: false, code: "no-shellcheck" })
    expect(getFound(".EXE;.CMD")).toEqual({
      ok: true,
      flag: `-shellcheck=${path.join(bin, "shellcheck.CMD")}`,
      skipped: false,
    })
  })

  it("does not take a folder named shellcheck as found", () => {
    mkdirSync(path.join(dir, "bin", SC), { recursive: true })
    const found = resolveShellcheck({
      setting: undefined,
      env: { PATH: path.join(dir, "bin") },
      cwd: dir,
      platform: HOST,
    })
    expect(found.ok).toBe(false)
  })

  it("on Windows, looks for shellcheck with each PATHEXT extension in PATH's ;-separated folders", () => {
    const bin = getBinFolder("shellcheck.EXE")
    const found = resolveShellcheck({
      setting: undefined,
      env: { Path: `${path.join(dir, "none")};${bin}`, PATHEXT: ".COM;.EXE" },
      cwd: dir,
      platform: "win32",
    })
    expect(found).toEqual({
      ok: true,
      flag: `-shellcheck=${path.join(bin, "shellcheck.EXE")}`,
      skipped: false,
    })
  })

  it("on Windows with no PATHEXT, looks for shellcheck.EXE", () => {
    const bin = getBinFolder("shellcheck.EXE")
    const found = resolveShellcheck({
      setting: undefined,
      env: { PATH: bin },
      cwd: dir,
      platform: "win32",
    })
    expect(found).toEqual({
      ok: true,
      flag: `-shellcheck=${path.join(bin, "shellcheck.EXE")}`,
      skipped: false,
    })
  })

  it("fails with none on PATH, naming an install command per OS and the setting that points at a binary", () => {
    const found = resolveShellcheck({
      setting: undefined,
      env: { PATH: path.join(dir, "none") },
      cwd: dir,
      platform: "linux",
    })
    expect(found).toEqual({
      ok: false,
      code: "no-shellcheck",
      message: `actionlint lints the shell in run: steps with shellcheck, and none is on PATH. ${SHELLCHECK_INSTALL}. Or set ${SHELLCHECK_SETTING} to the path of the shellcheck binary.`,
    })
    expect(SHELLCHECK_INSTALL).toBe(
      "Install it: `brew install shellcheck` (macOS), `sudo apt install shellcheck` (Debian, Ubuntu), `dnf install ShellCheck` (Fedora), `winget install --id koalaman.shellcheck` (Windows)",
    )
    expect(SHELLCHECK_SETTING).toBe(
      'package.json "internal-package-contract"."githubActions"."shellcheck"',
    )
  })

  it("fails with no PATH at all the same way", () => {
    const found = resolveShellcheck({ setting: undefined, env: {}, cwd: dir, platform: "linux" })
    expect(found).toMatchObject({ ok: false, code: "no-shellcheck" })
  })

  it("uses the binary the setting names, relative to the package root, over PATH", () => {
    getBinFolder(SC, "tools")
    const onPath = getBinFolder(SC)
    const found = resolveShellcheck({
      setting: `tools/${SC}`,
      env: { PATH: onPath },
      cwd: dir,
      platform: HOST,
    })
    expect(found).toEqual({
      ok: true,
      flag: `-shellcheck=${path.join(dir, "tools", SC)}`,
      skipped: false,
    })
  })

  it("fails when the setting names a file that is not there, naming the path and the fix", () => {
    const found = resolveShellcheck({ setting: "tools/none", env: {}, cwd: dir, platform: "linux" })
    expect(found).toEqual({
      ok: false,
      code: "shellcheck-setting",
      message: `${SHELLCHECK_SETTING} is "tools/none", and ${path.join(dir, "tools", "none")} is not a program shellcheck can run from. Point it at the shellcheck binary. ${SHELLCHECK_INSTALL}.`,
    })
  })

  it.each([[""], [true], [3], [null], [["skip"]], [{ path: "x" }]])(
    'fails on a setting that is neither "skip" nor a path (%j)',
    (setting) => {
      const found = resolveShellcheck({ setting, env: {}, cwd: dir, platform: "linux" })
      expect(found).toEqual({
        ok: false,
        code: "shellcheck-setting",
        message: `${SHELLCHECK_SETTING} must be "skip" or the path of the shellcheck binary; it is ${JSON.stringify(setting)}. Fix it in package.json.`,
      })
    },
  )

  it('with the opt-out "skip", turns shell lint off and says it is skipped, even with shellcheck on PATH', () => {
    const found = resolveShellcheck({
      setting: "skip",
      env: { PATH: getBinFolder("shellcheck") },
      cwd: dir,
      platform: "linux",
    })
    expect(found).toEqual({ ok: true, flag: "-shellcheck=", skipped: true })
  })
})

describe("readShellcheckSetting", () => {
  it("reads the setting from the package root's package.json", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { githubActions: { shellcheck: "skip" } } }),
    )
    expect(readShellcheckSetting(dir)).toBe("skip")
  })

  it.each([
    ["no package.json", undefined],
    ["no IPC block", {}],
    ["no githubActions block", { "internal-package-contract": {} }],
    ["no shellcheck key", { "internal-package-contract": { githubActions: {} } }],
    ["null for package.json", null],
    ["a null block", { "internal-package-contract": { githubActions: null } }],
    ["a non-object block", { "internal-package-contract": { githubActions: "skip" } }],
  ])("is undefined with %s", (_label, manifest) => {
    if (manifest !== undefined)
      writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest))
    expect(readShellcheckSetting(dir)).toBeUndefined()
  })
})

describe("the run script and shellcheck", () => {
  it("hands actionlint the shellcheck it found, ahead of the check's own arguments", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const bin = getBinFolder(SC)
    const spawn = vi.fn<(binary: string, args: string[]) => { status: number }>(() => ({
      status: 0,
    }))
    const env = { ACTIONLINT_BIN: "/opt/actionlint", PATH: bin }
    const code = await runActionlint(env, ["-format", "{{json .}}"], {
      spawn: spawn as never,
      cwd: dir,
      searchPlatform: HOST,
    })
    expect(code).toBe(0)
    expect(spawn).toHaveBeenCalledWith(
      "/opt/actionlint",
      [`-shellcheck=${path.join(bin, SC)}`, "-format", "{{json .}}"],
      { stdio: "inherit", env },
    )
    expect(stderr).not.toHaveBeenCalled()
  })

  it("looks for shellcheck as the platform it is told does", async () => {
    const bin = getBinFolder("tool")
    chmodSync(path.join(bin, "tool"), 0o644)
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        "internal-package-contract": { githubActions: { shellcheck: "bin/tool" } },
      }),
    )
    const spawn = vi.fn<(binary: string, args: string[]) => { status: number }>(() => ({
      status: 0,
    }))
    const code = await runActionlint({ ACTIONLINT_BIN: "/opt/actionlint" }, ["x-shellcheck=1"], {
      spawn: spawn as never,
      cwd: dir,
      searchPlatform: "win32",
    })
    expect(code).toBe(0)
    // An argument that only contains the flag's name is not the flag.
    expect(spawn.mock.calls[0]?.[1]).toEqual([
      `-shellcheck=${path.join(bin, "tool")}`,
      "x-shellcheck=1",
    ])
  })

  it("exits 3 with what to do when actionlint cannot start", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const code = await runActionlint({ ACTIONLINT_BIN: "/opt/actionlint" }, ["-shellcheck="], {
      spawn: (() => ({ error: new Error("spawn ENOENT"), status: null })) as never,
      cwd: dir,
    })
    expect(code).toBe(3)
    expect(stderr.mock.calls.map((c) => String(c[0])).join("")).toBe(
      "actionlint was not run (spawn-failed): /opt/actionlint could not start (spawn ENOENT). Point ACTIONLINT_BIN at a working actionlint, or unset it to use the verified copy.\n",
    )
  })

  it("fetches actionlint when ACTIONLINT_BIN is empty, and raises an error it does not know", async () => {
    const failure = new TypeError("fetch failed")
    const call = runActionlint(
      { ACTIONLINT_BIN: "", IPC_ACTIONLINT_CACHE: path.join(dir, "cache") },
      [],
      { platform: "linux", arch: "x64", fetch: () => Promise.reject(failure), cwd: dir },
    )
    await expect(call).rejects.toBe(failure)
  })

  it("runs nothing and exits 3 with one line saying why when no shellcheck is found", async () => {
    const spawn = vi.fn()
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const code = await runActionlint(
      { ACTIONLINT_BIN: "/opt/actionlint", PATH: path.join(dir, "none") },
      [],
      {
        spawn: spawn as never,
        cwd: dir,
        searchPlatform: "linux",
      },
    )
    expect(code).toBe(3)
    expect(spawn).not.toHaveBeenCalled()
    expect(stderr.mock.calls.map((c) => String(c[0])).join("")).toMatch(
      /^actionlint was not run \(no-shellcheck\): actionlint lints the shell in run: steps with shellcheck, and none is on PATH\. Install it: .*\n$/u,
    )
  })

  it("with the opt-out, prints that shell lint is skipped and runs actionlint with shellcheck off", async () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { githubActions: { shellcheck: "skip" } } }),
    )
    const spawn = vi.fn<(binary: string, args: string[]) => { status: number }>(() => ({
      status: 0,
    }))
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const code = await runActionlint({ ACTIONLINT_BIN: "/opt/actionlint" }, ["-no-color"], {
      spawn: spawn as never,
      cwd: dir,
      searchPlatform: "linux",
    })
    expect(code).toBe(0)
    expect(spawn.mock.calls[0]?.[1]).toEqual(["-shellcheck=", "-no-color"])
    expect(stderr.mock.calls.map((c) => String(c[0])).join("")).toBe(
      `actionlint ran without shell lint: shell lint skipped by opt-out (${SHELLCHECK_SETTING} is "skip"). Remove the setting to lint the shell in run: steps.\n`,
    )
  })

  it.each([["-shellcheck=/x/sc"], ["-shellcheck"], ["--shellcheck=/x/sc"]])(
    "leaves a shellcheck flag given by hand (%s) alone and looks for none",
    async (flag) => {
      const spawn = vi.fn<(binary: string, args: string[]) => { status: number }>(() => ({
        status: 0,
      }))
      const code = await runActionlint({ ACTIONLINT_BIN: "/opt/actionlint" }, [flag, "-verbose"], {
        spawn: spawn as never,
        cwd: dir,
        searchPlatform: "linux",
      })
      expect(code).toBe(0)
      expect(spawn.mock.calls[0]?.[1]).toEqual([flag, "-verbose"])
    },
  )

  it("fails on a bad setting before running anything", async () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { githubActions: { shellcheck: false } } }),
    )
    const spawn = vi.fn()
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const code = await runActionlint({ ACTIONLINT_BIN: "/opt/actionlint" }, [], {
      spawn: spawn as never,
      cwd: dir,
      searchPlatform: "linux",
    })
    expect(code).toBe(3)
    expect(spawn).not.toHaveBeenCalled()
    expect(stderr.mock.calls.map((c) => String(c[0])).join("")).toMatch(
      /^actionlint was not run \(shellcheck-setting\): /u,
    )
  })
})

describe("the GithubActions check and shellcheck", () => {
  it("hands on shellcheck's own variables by name", () => {
    expect(
      buildActionlintEnv({
        SHELLCHECK_OPTS: "-e SC1091",
        XDG_CONFIG_HOME: "/home/a/.config",
        HOME: "/home/a",
        OTHER: "x",
      }),
    ).toEqual({ SHELLCHECK_OPTS: "-e SC1091", XDG_CONFIG_HOME: "/home/a/.config", HOME: "/home/a" })
  })

  it("fails, naming the fix, when the run script found no shellcheck", async () => {
    const cwd = mkdtempSync(path.join(dir, "pkg-"))
    mkdirSync(path.join(cwd, ".github", "workflows"), { recursive: true })
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    const result = await createGithubActionsCheck({}).policy(
      makeContext(
        makeResult({
          exitCode: 3,
          stderr:
            "actionlint was not run (no-shellcheck): actionlint lints the shell in run: steps with shellcheck, and none is on PATH. Install it.\n",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "GitHub Actions: actionlint was not run. See docs/checks/GithubActions.md for where it comes from. actionlint lints the shell in run: steps with shellcheck, and none is on PATH. Install it.",
    })
  })

  it("records the opt-out in a passing result", async () => {
    const cwd = mkdtempSync(path.join(dir, "pkg-"))
    mkdirSync(path.join(cwd, ".github", "workflows"), { recursive: true })
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    const stderr = `actionlint ran without shell lint: shell lint skipped by opt-out (${SHELLCHECK_SETTING} is "skip"). Remove the setting to lint the shell in run: steps.\n`
    const policy = createGithubActionsCheck({}).policy
    expect(await policy(makeContext(makeJsonResult([], { stderr })))).toEqual({
      outcome: "pass",
      rationale: "GitHub Actions: actionlint reported 0 issues; shell lint skipped by opt-out.",
    })
    expect(await policy(makeContext(makeResult({ exitCode: 0, stderr })))).toEqual({
      outcome: "pass",
      rationale: "GitHub Actions: actionlint reported 0 issues; shell lint skipped by opt-out.",
    })
  })

  it("records the opt-out in a failing result too", async () => {
    const cwd = mkdtempSync(path.join(dir, "pkg-"))
    mkdirSync(path.join(cwd, ".github", "workflows"), { recursive: true })
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    const stderr = `actionlint ran without shell lint: shell lint skipped by opt-out (${SHELLCHECK_SETTING} is "skip"). Remove the setting to lint the shell in run: steps.\n`
    const result = await createGithubActionsCheck({}).policy(
      makeContext(
        makeJsonResult([{ message: "m", filepath: "ci.yml", line: 1, column: 2 }], {
          exitCode: 1,
          stderr,
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "GitHub Actions: actionlint reported 1 issue(s); shell lint skipped by opt-out. Fix each one:\n- ci.yml:1:2 m",
    })
  })
})
