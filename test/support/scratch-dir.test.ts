import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { assertScratchDir } from "./scratch-dir.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "../..")
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("assertScratchDir", () => {
  it("refuses the repository root", () => {
    expect(() => assertScratchDir(REPO_ROOT)).toThrow(
      /is not a scratch folder: it is not inside the temp folder/,
    )
  })

  it("refuses a folder inside the repository", () => {
    expect(() => assertScratchDir(path.join(REPO_ROOT, "test"))).toThrow(/is not a scratch folder/)
  })

  it("refuses a path that does not exist, naming why, rather than failing on the missing folder", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "scratch-dir-"))
    made.push(dir)
    expect(() => assertScratchDir(path.join(dir, "missing"))).toThrow(
      /is not a scratch folder: it does not exist/,
    )
  })

  it("refuses the temp folder itself", () => {
    expect(() => assertScratchDir(os.tmpdir())).toThrow(
      /is not a scratch folder: it is not inside the temp folder/,
    )
  })

  it("refuses an empty path, which would resolve to the working folder", () => {
    expect(() => assertScratchDir("")).toThrow(/is not a scratch folder: the path is empty/)
  })

  it("refuses a path of only spaces by name, as it does an empty one", () => {
    expect(() => assertScratchDir("  \t")).toThrow(/is not a scratch folder: the path is empty/)
  })

  it("guard: returns the real path of a folder made under the temp folder", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "scratch-dir-"))
    made.push(dir)
    expect(assertScratchDir(dir)).toBe(realpathSync(dir))
  })
})
