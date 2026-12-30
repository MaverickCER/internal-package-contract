import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  GIT_ISOLATION_PREFIX,
  formatIsolatedGlobalConfig,
  listInheritedGlobalConfigs,
  quoteGitConfigValue,
} from "./git-isolation.js"
import { assertScratchDir } from "./scratch-dir.js"

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  const dir = assertScratchDir(mkdtempSync(path.join(os.tmpdir(), prefix)))
  made.push(dir)
  return dir
}

/**
 * git with a given global config and none of the outer repository's GIT_* pointers. Its exit status is asserted, not
 * thrown: a lookup that finds nothing (git exits 1) then fails the test as an assertion, which a red can tell apart
 * from a broken setup.
 */
function readGit(cwd: string, globalConfig: string, ...args: string[]): string {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig }
  for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) Reflect.deleteProperty(env, key)
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8" })
  expect(result.status, `git ${args.join(" ")}: ${result.stderr}`).toBe(0)
  return result.stdout.trim()
}

describe("git isolation", () => {
  it("is in effect for this file: the global hooks folder exists and is empty", () => {
    const { GIT_CONFIG_GLOBAL: config = "" } = process.env
    expect(path.basename(config)).toBe("gitconfig")
    const hooks = readGit(os.tmpdir(), config, "config", "--global", "--get", "core.hooksPath")
    expect(readdirSync(hooks)).toEqual([])
  })

  it("quotes backslashes and quotes, so a Windows path reads back unchanged", () => {
    expect(quoteGitConfigValue('C:\\Users\\a"b')).toBe('"C:\\\\Users\\\\a\\"b"')
  })

  it("includes an inherited GIT_CONFIG_GLOBAL alone, else the XDG file and then ~/.gitconfig", () => {
    expect(listInheritedGlobalConfigs({ GIT_CONFIG_GLOBAL: "/x/cfg" }, "/home/me")).toEqual([
      "/x/cfg",
    ])
    expect(listInheritedGlobalConfigs({ XDG_CONFIG_HOME: "/xdg" }, "/home/me")).toEqual([
      path.join("/xdg", "git", "config"),
      path.join("/home/me", ".gitconfig"),
    ])
    expect(listInheritedGlobalConfigs({ GIT_CONFIG_GLOBAL: "" }, "/home/me")).toEqual([
      path.join("/home/me", ".config", "git", "config"),
      path.join("/home/me", ".gitconfig"),
    ])
  })

  it("keeps the included settings, swaps the hooks folder, and lets the repository's own config win", () => {
    // The folder name holds characters a gitconfig value must quote or escape, so git reads it back only if the quoting
    // is right. Each platform takes the hostile characters it allows: Windows refuses a double quote in a file name, and
    // there the temp path's backslashes also test the backslash escape.
    const hostile = {
      posix: { name: "a double quote, an apostrophe, a space and a semicolon", chars: `"' ;` },
      windows: { name: "an apostrophe, a space and a semicolon", chars: "' ;" },
    }
    const row = process.platform === "win32" ? hostile.windows : hostile.posix
    const dir = scratch(`${GIT_ISOLATION_PREFIX}test-${row.chars}-`)
    expect(path.basename(dir), row.name).toContain(row.chars)
    const inherited = path.join(dir, "inherited")
    writeFileSync(
      inherited,
      "[user]\n\tname = Inherited Name\n[core]\n\thooksPath = /machine/hooks\n",
    )
    const emptyHooks = path.join(dir, "empty-hooks")
    mkdirSync(emptyHooks)
    const config = path.join(dir, "gitconfig")
    writeFileSync(
      config,
      formatIsolatedGlobalConfig([inherited, path.join(dir, "missing")], emptyHooks),
    )
    // `git config --global` follows [include] only with --includes; a plain lookup across every scope follows it always.
    expect(readGit(dir, config, "config", "--global", "--includes", "--get", "user.name")).toBe(
      "Inherited Name",
    )
    expect(readGit(dir, config, "config", "--get", "user.name")).toBe("Inherited Name")
    expect(readGit(dir, config, "config", "--global", "--get", "core.hooksPath")).toBe(emptyHooks)
    const repo = path.join(dir, "repo")
    mkdirSync(repo)
    readGit(repo, config, "-c", `core.hooksPath=${emptyHooks}`, "init", "-q")
    readGit(repo, config, "config", "core.hooksPath", "/repo/hooks")
    expect(readGit(repo, config, "config", "--get", "core.hooksPath")).toBe("/repo/hooks")
  })
})
