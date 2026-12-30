// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Headings the standard writes or ships are plain text. GitHub and TypeDoc make heading ids differently: TypeDoc
// gives a heading that is all code span the id "_", and treats "&" and "--" differently from GitHub ("init --privacy"
// is init-privacy on TypeDoc, init---privacy on GitHub). Plain text gets the same id on both, so a #link works on
// both sites.
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { COPIES, MANAGED } from "../scripts/managed-files/inspect.mjs"
import { renderApi } from "../scripts/skill/render.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const UNSAFE = /[`&]|--/u

/** @returns each Markdown heading in `text` outside fenced code that holds a backtick, "&" or "--". */
function getUnsafeHeadings(text: string): string[] {
  let fenced = false
  return text.split("\n").filter((line) => {
    if (/^\s*(?:```|~~~)/u.test(line)) fenced = !fenced
    return !fenced && /^#{1,6} /u.test(line) && UNSAFE.test(line)
  })
}

describe("plain-text headings", () => {
  it("finds the headings it is meant to refuse", () => {
    expect(
      getUnsafeHeadings(
        "# a\n## `pkg/entry`\n### init --privacy\n#### A & B\n```\n# `in fence`\n```\n",
      ),
    ).toEqual(["## `pkg/entry`", "### init --privacy", "#### A & B"])
  })

  it("holds in every Markdown file sync writes, and in this package's own benchmark guides", () => {
    const files = [...MANAGED, ...COPIES]
      .map((entry: { from: string }) => entry.from)
      .filter((from) => from.endsWith(".md"))
      .concat(["benchmarks/WRITING-BENCHMARKS.md", "benchmarks/READING-BENCHMARKS.md"])
    expect(files.length).toBeGreaterThanOrEqual(6)
    const found = files.flatMap((file) =>
      getUnsafeHeadings(readFileSync(path.join(ROOT, file), "utf8")).map(
        (line) => `${file}: ${line}`,
      ),
    )
    expect(found).toEqual([])
  })

  it("holds in the skill's references/api.md, which heads each entry point with its import name", () => {
    const text = renderApi({
      name: "@acme/widget",
      version: "1.0.0",
      description: "Widgets.",
      repository: "https://github.com/acme/widget",
      skill: undefined,
      entries: [
        {
          specifier: "@acme/widget/sub",
          purpose: "sub helpers",
          tier: "Stable",
          api: [
            { name: "make", kind: "Function", tag: "Public", signature: "function make(): void" },
          ],
        },
      ],
      problems: [],
    })
    expect(text).toMatch(/^## @acme\/widget\/sub$/mu)
    expect(getUnsafeHeadings(text)).toEqual([])
  })

  it("holds in the benchmark report's pinned outputs, which head each function with its name", () => {
    const snapshots = [
      "benchmark-report-complete",
      "benchmark-report-docs-path",
      "benchmark-report-multi-variable",
      "benchmark-report-no-end-to-end",
      "benchmark-report-rare",
    ].map((name) => path.join(ROOT, "test", "__snapshots__", `${name}.snap`))
    const text = snapshots.map((file) => readFileSync(file, "utf8")).join("\n")
    expect(text).toMatch(/^### sum$/mu)
    expect(getUnsafeHeadings(text)).toEqual([])
  })
})
