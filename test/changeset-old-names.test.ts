// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A pending changeset becomes a CHANGELOG entry that consumers copy. Its code must call the names the package exports
// now, not the names MIGRATING.md's naming table retired. Only the rename's own changeset names old names on purpose.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const SECTION = "### Exported names follow the naming rules"
const OPTIONS_SECTION = "#### Functions that take one options object"
const RENAME_CHANGESET = "naming-rules-rename.md"

/** Old names from MIGRATING.md's naming table that are not also a new name in it. */
function getRetiredNames(migrating: string): Set<string> {
  const lines = migrating.split("\n")
  const start = lines.indexOf(SECTION)
  const end = lines.findIndex(
    (line, index) => index > start && (line.startsWith("### ") || line === OPTIONS_SECTION),
  )
  const olds = new Set<string>()
  const news = new Set<string>()
  for (const line of lines.slice(start + 1, end)) {
    if (!line.startsWith("| `")) continue
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim().replaceAll("`", ""))
    olds.add(cells[1]!)
    news.add(cells[2]!)
  }
  for (const name of news) olds.delete(name)
  return olds
}

/** Each code span or fenced block in a Markdown text that calls a retired name, as "line: name". */
function findRetiredCalls(text: string, retired: ReadonlySet<string>): string[] {
  const found: string[] = []
  for (const match of text.matchAll(/```[^\n]*\n([\s\S]*?)```|`([^`\n][^`]*)`/g)) {
    const code = match[1] ?? match[2] ?? ""
    const line = text.slice(0, match.index).split("\n").length
    for (const name of retired) {
      // A call: not part of a longer name and not a member access, though a spread (`...name(`) counts.
      const call = new RegExp(
        `(?<![\\w$])(?:(?<=\\.\\.\\.)|(?<!\\.))${name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\(`,
      )
      if (call.test(code)) found.push(`${String(line)}: ${name}`)
    }
  }
  return found
}

const MIGRATING_TEXT = readFileSync(path.join(ROOT, "MIGRATING.md"), "utf8")
const RETIRED_NAMES = getRetiredNames(MIGRATING_TEXT)

describe("pending changesets call only current names", () => {
  it("reads the retired names from MIGRATING.md's naming table", () => {
    expect(RETIRED_NAMES.size).toBe(227)
    expect(RETIRED_NAMES.has("typedConfig")).toBe(true)
    expect(RETIRED_NAMES.has("createTypedConfig")).toBe(false)
  })

  it("finds a retired name called in a code span, in a fenced block, and after a spread", () => {
    const text = [
      "Use `typedConfig({ a })` here.",
      "```ts",
      "const x = typedConfig()",
      "```",
      "Spread `[...base, ...typedConfig({ b:",
      "c })]` too. Not `createTypedConfig()`, `x.typedConfig()` or prose typedConfig().",
    ].join("\n")
    expect(findRetiredCalls(text, RETIRED_NAMES)).toEqual([
      "1: typedConfig",
      "2: typedConfig",
      "5: typedConfig",
    ])
  })

  it("has no pending changeset, other than the rename's own, that calls a retired name", () => {
    const folder = path.join(ROOT, ".changeset")
    const files = readdirSync(folder).filter(
      (name) => name.endsWith(".md") && name !== RENAME_CHANGESET,
    )
    expect(files.length).toBeGreaterThan(0)
    const problems = files.flatMap((name) =>
      findRetiredCalls(readFileSync(path.join(folder, name), "utf8"), RETIRED_NAMES).map(
        (hit) => `.changeset/${name}:${hit}`,
      ),
    )
    expect(problems).toEqual([])
  })
})
