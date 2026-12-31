// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What DocsLinks hands linkinator as a start path. linkinator gives glob only its start paths, so a start path taken
// from consumer config or document text would make glob's input untrusted (the glob advisories GHSA-qxr8-q827-836c and
// GHSA-ph72-6qx5-m2gq are about `ignore` and `includeChildMatches`, which linkinator never passes). Each crawl must start at a literal written in the code.
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { getLinkinatorOptions } from "../scripts/docs-links-args.mjs"

const SOURCE = readFileSync(
  path.resolve(import.meta.dirname, "../scripts/check-docs-links.mjs"),
  "utf8",
)

describe("the start paths DocsLinks gives linkinator", () => {
  it("are literals written in the code, README.md and docs only", () => {
    const calls = [...SOURCE.matchAll(/await runLinkinator\(([^)]*)\)/gu)].map((m) => m[1] ?? "")
    expect(calls).toHaveLength(2)
    const starts = calls.map(
      (args) => /^\{ path: "([^"]+)", recurse: true(?:, markdown: true)? \}$/u.exec(args)?.[1],
    )
    expect(starts).toEqual(["README.md", "docs"])
  })

  it("are not replaced by the shared options", () => {
    const crawl = { path: "README.md", recurse: true }
    const options = getLinkinatorOptions(crawl, 4000, () => {})
    expect(options.path).toBe("README.md")
    expect(Object.keys(options)).not.toContain("ignore")
  })
})
