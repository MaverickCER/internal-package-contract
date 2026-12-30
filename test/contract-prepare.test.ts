import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  spawnOptions,
  BENCHMARK_PAGE_SCRIPT,
  getDefinesBenchmarkPage,
  prepare,
} from "../scripts/contract-prepare.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-prepare-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getManifest = (scripts?: Record<string, unknown>): void =>
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts }))

describe("getDefinesBenchmarkPage", () => {
  it("is true only for a package.json whose docs:benchmarks script is a string", () => {
    expect(BENCHMARK_PAGE_SCRIPT).toBe("docs:benchmarks")
    expect(getDefinesBenchmarkPage(dir)).toBe(false)
    getManifest()
    expect(getDefinesBenchmarkPage(dir)).toBe(false)
    getManifest({ build: "tsup" })
    expect(getDefinesBenchmarkPage(dir)).toBe(false)
    getManifest({ "docs:benchmarks": 1 })
    expect(getDefinesBenchmarkPage(dir)).toBe(false)
    getManifest({ "docs:benchmarks": "node render.mjs" })
    expect(getDefinesBenchmarkPage(dir)).toBe(true)
  })
})

describe("prepare", () => {
  const getHarness = (status = 0) => {
    const written: string[] = []
    const calls: [string, string[], string][] = []
    return {
      written,
      calls,
      out: { write: (text: string) => written.push(text) },
      spawn: (command: string, args: string[], cwd: string) => {
        calls.push([command, args, cwd])
        return status
      },
    }
  }
  it("does nothing, and says nothing, when the package does not define the script", () => {
    const h = getHarness()
    getManifest({ build: "tsup" })
    prepare({ cwd: dir, out: h.out, spawn: h.spawn })
    expect(h.calls).toEqual([])
    expect(h.written).toEqual([])
  })
  it("builds the page first, saying so, when the package defines the script", () => {
    const h = getHarness()
    getManifest({ "docs:benchmarks": "node render.mjs" })
    prepare({ cwd: dir, out: h.out, spawn: h.spawn })
    expect(h.calls).toEqual([["npm", ["run", "--silent", "docs:benchmarks"], dir]])
    expect(h.written).toEqual([
      "[contract] npm run docs:benchmarks (the benchmark page the docs link to)\n",
    ])
  })
  it("stops the run, with the way out, when the page cannot be built", () => {
    const h = getHarness(1)
    getManifest({ "docs:benchmarks": "node render.mjs" })
    expect(() => {
      prepare({ cwd: dir, out: h.out, spawn: h.spawn })
    }).toThrow(
      "`npm run docs:benchmarks` failed, so the benchmark page the docs link to does not exist. Fix it, or remove the script if this package has no benchmark history.",
    )
  })
  it("runs the real npm script when no seam is given", () => {
    const h = getHarness()
    getManifest({ "docs:benchmarks": "node -e \"require('fs').writeFileSync('built.txt','ok')\"" })
    prepare({ cwd: dir, out: h.out })
    expect(readFileSync(path.join(dir, "built.txt"), "utf8")).toBe("ok")
    getManifest({ "docs:benchmarks": 'node -e "process.exit(3)"' })
    expect(() => {
      prepare({ cwd: dir, out: h.out })
    }).toThrow("failed")
  })

  it("runs the command in the repository and lets what it prints reach the person running the contract", () => {
    expect(spawnOptions("/repo")).toEqual({ cwd: "/repo", stdio: "inherit" })
  })
})
