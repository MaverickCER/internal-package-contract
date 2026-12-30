import { describe, expect, it } from "vitest"
import { EXCLUDED_SEGMENTS, getIsExcludedSourcePath } from "../scripts/source-exclusions.mjs"

describe("getIsExcludedSourcePath", () => {
  it("names the folders no source scan reads", () => {
    expect(EXCLUDED_SEGMENTS).toEqual(["/node_modules/", "/fixtures/", "/dist/", "/.git/"])
  })

  it.each([
    "node_modules/pkg/index.ts",
    "src/node_modules/pkg/index.ts",
    "test/fixtures/a.ts",
    "dist/index.js",
    "packages/a/dist/",
    ".git/hooks/x.js",
    ".stryker-tmp/sandbox-1/src/a.ts",
    ".stryker-tmp-shard2/",
  ])("leaves out %s", (relative) => {
    expect(getIsExcludedSourcePath(relative)).toBe(true)
  })

  it.each([
    ".generated/x.ts",
    "src/.generated/",
    "src/index.ts",
    "distribution/a.ts",
    "src/.stryker-tmp-notes.ts",
    ".github/x.mjs",
  ])("reads %s", (relative) => {
    expect(getIsExcludedSourcePath(relative)).toBe(false)
  })
})
