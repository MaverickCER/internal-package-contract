// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const REQUIRE = createRequire(import.meta.url)
/** Reads a JSON file that may hold comments, as tsdoc.json files do. */
const readCommented = (file: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .replace(/^\s*\/\/.*$/gmu, ""),
  ) as Record<string, unknown>
const tagNames = (config: Record<string, unknown>) =>
  ((config["tagDefinitions"] ?? []) as { tagName: string }[]).map(({ tagName }) => tagName)

describe("the TSDoc file API Extractor reads (config/api-extractor-tsdoc.json)", () => {
  const bundled = readCommented(path.join(REPO_ROOT, "config", "api-extractor-tsdoc.json"))

  it("extends API Extractor's own definitions and marks only its own tags supported, adding to the base list", () => {
    expect(bundled["extends"]).toEqual(["@microsoft/api-extractor/extends/tsdoc-base.json"])
    // tsdoc-base lists the tags API Extractor supports, so a tag missing from that list is "not supported by this
    // tool". This file adds its own tags to the list and turns none of the base ones off.
    expect(bundled["supportForTags"]).toEqual(
      Object.fromEntries(tagNames(bundled).map((tag) => [tag, true])),
    )
  })

  it("defines exactly the block tags typedoc.json adds beyond TypeDoc's and API Extractor's own", () => {
    const typedoc = readCommented(path.join(REPO_ROOT, "config", "typedoc.json"))
    const base = readCommented(REQUIRE.resolve("@microsoft/api-extractor/extends/tsdoc-base.json"))
    const typedocOwn = readCommented(REQUIRE.resolve("typedoc/tsdoc.json"))
    // TSDoc's standard tags (@jsx among them) are defined before any file is read; defining one again throws.
    const tsdoc = REQUIRE(
      REQUIRE.resolve("@microsoft/tsdoc", {
        paths: [path.dirname(REQUIRE.resolve("@microsoft/tsdoc-config/package.json"))],
      }),
    ) as { StandardTags: { allDefinitions: readonly { tagName: string }[] } }
    const known = new Set([
      ...tsdoc.StandardTags.allDefinitions.map(({ tagName }) => tagName),
      ...tagNames(typedocOwn),
      ...tagNames(base),
      ...Object.keys((base["supportForTags"] ?? {}) as object),
    ])
    const added = (typedoc["blockTags"] as string[]).filter((tag) => !known.has(tag))
    expect(added).toContain("@error")
    expect(tagNames(bundled).sort()).toEqual([...added].sort())
    for (const definition of bundled["tagDefinitions"] as { syntaxKind: string }[])
      expect(definition.syntaxKind).toBe("block")
  })
})
