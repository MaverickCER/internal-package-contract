// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getIsEntryPoint } from "../scripts/entry-point.mjs"
import { getSourceRoot } from "./support/source-root.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
/** Where a script is read as text, as it was written. */
const SOURCE_ROOT = getSourceRoot(REPO_ROOT)
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-entry-point-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// A package reaches this one's scripts through node_modules, which a workspace or a linked install makes a symlink.
// Node gives a module its real path but leaves process.argv[1] as typed, so a script that compares the two as
// written does nothing there, and exits 0.
describe("getIsEntryPoint", () => {
  it("is true for the script node started, through a symlink to its folder too", () => {
    const folder = mkdtempSync(path.join(dir, "real-"))
    writeFileSync(path.join(folder, "s.mjs"), "")
    symlinkSync(folder, path.join(dir, "link"), "junction")
    const url = pathToFileURL(path.join(folder, "s.mjs")).href
    expect(getIsEntryPoint(url, path.join(folder, "s.mjs"))).toBe(true)
    expect(getIsEntryPoint(url, path.join(dir, "link", "s.mjs"))).toBe(true)
    expect(
      getIsEntryPoint(url, path.relative(process.cwd(), path.join(dir, "link", "s.mjs"))),
    ).toBe(true)
    expect(getIsEntryPoint(url, path.join(folder, "other.mjs"))).toBe(false)
    expect(getIsEntryPoint(url, undefined)).toBe(false)
    expect(getIsEntryPoint(url, "")).toBe(false)
  })

  it("compares a path with a space and a percent sign by its file, not its URL spelling", () => {
    const folder = path.join(dir, "a b%20c")
    mkdirSync(folder)
    writeFileSync(path.join(folder, "s.mjs"), "")
    symlinkSync(folder, path.join(dir, "link 50%"), "junction")
    const url = pathToFileURL(path.join(folder, "s.mjs")).href
    expect(getIsEntryPoint(url, path.join(folder, "s.mjs"))).toBe(true)
    expect(getIsEntryPoint(url, path.join(dir, "link 50%", "s.mjs"))).toBe(true)
    expect(getIsEntryPoint(url, path.join(dir, "a b c", "s.mjs"))).toBe(false)
  })

  it("never throws: a URL that names no file, or a started path that is not there, is false", () => {
    const file = path.join(dir, "s.mjs")
    writeFileSync(file, "")
    expect(getIsEntryPoint("https://example.invalid/s.mjs", file)).toBe(false)
    expect(getIsEntryPoint("not a url", file)).toBe(false)
    expect(getIsEntryPoint(pathToFileURL(file).href, path.join(dir, "missing.mjs"))).toBe(false)
    expect(getIsEntryPoint(pathToFileURL(file).href, "\0")).toBe(false)
    // Neither is there: compared as written.
    const missing = pathToFileURL(path.join(dir, "missing.mjs")).href
    expect(getIsEntryPoint(missing, path.join(dir, "other.mjs"))).toBe(false)
    expect(getIsEntryPoint(missing, path.join(dir, "missing.mjs"))).toBe(true)
  })
})

describe("the actionlint runner reached through a symlinked folder", () => {
  it("runs actionlint and returns its exit code, rather than doing nothing", () => {
    symlinkSync(REPO_ROOT, path.join(dir, "standard"), "junction")
    // The runner passes its -shellcheck flag first (actionlint reads flags before file names), here the opt-out's
    // empty one. Node stands in for actionlint: it refuses that flag as an invalid argument, exit code 9
    // (https://nodejs.org/api/process.html#exit-codes), which proves the runner started the binary with it.
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { githubActions: { shellcheck: "skip" } } }),
    )
    const out = spawnSync(
      process.execPath,
      [path.join(dir, "standard", "scripts", "actionlint", "run.mjs"), "x.yml"],
      {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, ACTIONLINT_BIN: process.execPath },
      },
    )
    expect(out.stderr).toContain("actionlint ran without shell lint: shell lint skipped by opt-out")
    expect(out.stderr).toContain("-shellcheck=")
    expect(out.status).toBe(9)
  })
})

/** Every bin, script and check file this package ships or runs, with its text. */
const getSources = () => {
  const found: { file: string; text: string }[] = []
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(SOURCE_ROOT, rel), { withFileTypes: true })) {
      const next = path.join(rel, entry.name)
      if (entry.isDirectory()) walk(next)
      else if (/\.(?:mjs|js|cjs|ts|mts)$/u.test(entry.name) && !entry.name.endsWith(".d.mts"))
        found.push({ file: next, text: readFileSync(path.join(SOURCE_ROOT, next), "utf8") })
    }
  }
  for (const rel of ["bin", "scripts", "checks", "hooks"]) walk(rel)
  return found
}

/** The ways a script can compare the started path with its own as written, each of which misses a symlink. */
const AS_WRITTEN = [
  /import\.meta\.url\s*===\s*pathToFileURL\(/u,
  /pathToFileURL\([^)]*process\.argv\[1\][^)]*\)\)?\.href\s*===/u,
  /===\s*fileURLToPath\(import\.meta\.url\)/u,
  /fileURLToPath\(import\.meta\.url\)\s*===/u,
  /import\.meta\.url\s*===\s*`file:\/\/\$\{/u,
  /`file:\/\/\$\{[^`]*`\s*===\s*import\.meta\.url/u,
  /require\.main\s*===\s*module/u,
]
const getComparesAsWritten = (text: string) => AS_WRITTEN.some((pattern) => pattern.test(text))

describe("the entry check of every script", () => {
  it.each([
    [
      "the module URL against a URL of argv[1]",
      "if (import.meta.url === pathToFileURL(process.argv[1]).href) {",
    ],
    [
      "a URL of argv[1] against the module URL",
      "if (pathToFileURL(process.argv[1]).href === import.meta.url) {",
    ],
    [
      "a resolved argv[1] against the module file",
      "path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)",
    ],
    [
      "the module file against argv[1]",
      "if (fileURLToPath(import.meta.url) === process.argv[1]) {",
    ],
    [
      "the module URL against a file:// template",
      "if (import.meta.url === `file://${process.argv[1]}`) {",
    ],
    [
      "a file:// template against the module URL",
      "if (`file://${process.argv[1]}` === import.meta.url) {",
    ],
    ["require.main in CommonJS", "if (require.main === module) main()"],
  ])("finds %s", (_name, line) => {
    expect(getComparesAsWritten(line)).toBe(true)
  })

  it("leaves getIsEntryPoint and a module's own folder alone", () => {
    expect(getComparesAsWritten("if (isEntryPoint(import.meta.url)) {")).toBe(false)
    expect(
      getComparesAsWritten(
        'const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")',
      ),
    ).toBe(false)
  })

  it("goes through getIsEntryPoint, never a comparison of argv[1] with the module's path as written", () => {
    const asWritten = getSources().filter(({ text }) => getComparesAsWritten(text))
    expect(asWritten.map(({ file }) => file)).toEqual([])
  })
})
