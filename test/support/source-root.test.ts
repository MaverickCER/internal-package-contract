import path from "node:path"
import { describe, expect, it } from "vitest"

import { getSourceRoot } from "./source-root.js"

const getPath = (...parts: string[]): string => parts.join(path.sep)

describe("getSourceRoot", () => {
  it("returns the original tree for a mutation copy, under any folder name a run may set", () => {
    for (const name of [".stryker-tmp", ".stryker-tmp-shard1"])
      expect(getSourceRoot(getPath("", "work", "repo", name, "sandbox-1"))).toBe(
        getPath("", "work", "repo"),
      )
  })

  it("returns any other root as it is", () => {
    const root = getPath("", "work", "stryker-tmp", "repo")
    expect(getSourceRoot(root)).toBe(root)
  })

  it("starts from this repository", () => {
    expect(path.resolve(import.meta.dirname, "../..").startsWith(getSourceRoot())).toBe(true)
  })
})
