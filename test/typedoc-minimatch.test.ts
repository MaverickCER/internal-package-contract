// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { addMatchOne } from "../config/typedoc-minimatch.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const PLUGIN = path.join(ROOT, "config", "typedoc-minimatch.mjs")
const requireHere = createRequire(import.meta.url)

/** The part of minimatch's class the plugin uses. */
interface Pattern {
  set: unknown[]
  negate: boolean
  match(file: string, partial?: boolean): boolean
  matchOne(file: string[], row: unknown, partial: boolean): boolean
}
/** A class of its own for each test, so none sees what another added. */
function createPattern(pattern: string): Pattern {
  const { Minimatch } = requireHere("minimatch") as { Minimatch: new (text: string) => Pattern }
  class Own extends Minimatch {}
  addMatchOne(Own)
  return new Own(pattern)
}

describe("addMatchOne()", () => {
  it("matches one row of a pattern, whole or in part", () => {
    const pattern = createPattern("src/{a,b/c}")
    const [first, second] = pattern.set
    expect(pattern.set).toHaveLength(2)
    expect(pattern.matchOne(["src", "a"], first, false)).toBe(true)
    expect(pattern.matchOne(["src", "a"], second, false)).toBe(false)
    expect(pattern.matchOne(["src", "b"], second, false)).toBe(false)
    expect(pattern.matchOne(["src", "b"], second, true)).toBe(true)
    expect(pattern.matchOne(["docs"], first, true)).toBe(false)
  })

  it("reads the row alone under a negated pattern, and leaves the pattern as it was", () => {
    const pattern = createPattern("!src/*")
    const { set } = pattern
    expect(pattern.matchOne(["src", "a"], set[0], false)).toBe(true)
    expect(pattern.set).toBe(set)
    expect(pattern.negate).toBe(true)
    expect(pattern.match("src/a")).toBe(false)
  })

  it("leaves the pattern as it was when a match throws", () => {
    const pattern = createPattern("!src/*")
    const { set } = pattern
    pattern.match = () => {
      throw new Error("no")
    }
    expect(() => pattern.matchOne(["src"], set[0], true)).toThrow("no")
    expect([pattern.set, pattern.negate]).toEqual([set, true])
  })

  it("keeps the method a minimatch has", () => {
    const matchOne = (): boolean => true
    class Old {}
    Object.assign(Old.prototype, { matchOne })
    addMatchOne(Old)
    expect((Old.prototype as { matchOne?: unknown }).matchOne).toBe(matchOne)
  })
})

describe("TypeDoc with the plugin", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-typedoc-minimatch-"))
    mkdirSync(path.join(dir, "src", "inner"), { recursive: true })
    writeFileSync(path.join(dir, "src", "a.ts"), "/** A. */\nexport const a = 1\n")
    writeFileSync(path.join(dir, "src", "inner", "b.ts"), "/** B. */\nexport const b = 2\n")
    writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true, types: [] }, include: ["src"] }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const runTypedoc = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        path.join(path.dirname(requireHere.resolve("typedoc")), "..", "bin", "typedoc"),
        ...["--entryPoints", "src/**/*.ts", "--readme", "none", "--out", "site", ...args],
      ],
      { cwd: dir, encoding: "utf8" },
    )

  it("walks folders and documents what is in them", { timeout: 120_000 }, () => {
    const { status, stdout, stderr } = runTypedoc("--plugin", PLUGIN)
    expect(status, stdout + stderr).toBe(0)
    expect(existsSync(path.join(dir, "site", "modules", "inner_b.html"))).toBe(true)
  })

  it("still needs it: TypeDoc stops without the plugin", { timeout: 120_000 }, () => {
    const { status, stdout, stderr } = runTypedoc()
    expect(status).not.toBe(0)
    expect(stdout + stderr).toContain("matchOne is not a function")
  })
})

describe("this repository's tree", () => {
  it("holds no copy of minimatch 10, and keeps no reviewed advisory", () => {
    const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
      packages: Record<string, { version?: string }>
    }
    const versions = Object.entries(lock.packages)
      .filter(([key]) => key.endsWith("node_modules/minimatch"))
      .map(([, entry]) => entry.version)
    expect(versions.length).toBeGreaterThan(0)
    for (const version of versions) expect(version).toMatch(/^11\./u)
    expect(existsSync(path.join(ROOT, ".repo-contract", "dev-advisories.json"))).toBe(false)
  })
})
