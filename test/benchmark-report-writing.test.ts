// Every package's BENCHMARKS.md comes from this generator, so its own words follow the family's writing rules:
// sentences of at most 25 words, no dash used as punctuation (the Prose check's rule), and headings that never
// skip a level. The rendered reports are the snapshots the exact-output tests write, one per kind of run, whose
// suites use short text of their own, so any failure here is the generator's.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { getProseDashLines } from "../scripts/prose.mjs"

const MAX_WORDS = 25
const FOLDER = path.join(import.meta.dirname, "__snapshots__")
const REPORTS = readdirSync(FOLDER).filter((name) => /^benchmark-report-.*\.snap$/u.test(name))

/** @returns each prose sentence outside code, tables and headings, with code spans and link targets removed. */
function getSentences(markdown: string): string[] {
  const prose = markdown
    .replaceAll(/```[\s\S]*?```/gu, "")
    .split("\n")
    .filter((line) => !line.startsWith("|") && !line.startsWith("#"))
    .map((line) =>
      line
        .replaceAll(/`[^`]*`/gu, "X")
        .replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .replaceAll(/[*_>]/gu, "")
        .replace(/^\s*- /u, ""),
    )
  return prose.flatMap((line) => line.split(/(?<=[.!?])\s+/u)).filter((s) => s.trim() !== "")
}

/** @returns `line: hN after hM` for each heading more than one level below the one before it. */
function getSkippedLevels(markdown: string): string[] {
  const skips: string[] = []
  let previous = 0
  for (const [index, line] of markdown.split("\n").entries()) {
    const level = /^(#{1,6}) /u.exec(line)?.[1]?.length
    if (level === undefined) continue
    if (previous > 0 && level > previous + 1)
      skips.push(`${String(index + 1)}: h${String(level)} after h${String(previous)}`)
    previous = level
  }
  return skips
}

it("has a rendered report for each kind of run to read", () => {
  expect(REPORTS.length).toBeGreaterThanOrEqual(5)
})

describe.each(REPORTS)("%s", (name) => {
  const text = readFileSync(path.join(FOLDER, name), "utf8")

  it(`keeps every sentence to ${String(MAX_WORDS)} words or fewer`, () => {
    const long = getSentences(text)
      .map((sentence) => ({ words: sentence.trim().split(/\s+/u).length, sentence }))
      .filter(({ words }) => words > MAX_WORDS)
    expect(long).toEqual([])
  })

  it("never skips a heading level", () => {
    expect(getSkippedLevels(text)).toEqual([])
  })

  it("uses no dash as punctuation", () => {
    expect(getProseDashLines("BENCHMARKS.md", text)).toEqual([])
  })
})

it("the reader finds what it is meant to find", () => {
  const long = `${"word ".repeat(26).trim()}.`
  expect(getSentences(`${long} Short one.\n| ${long} |\n\`\`\`\n${long}\n\`\`\``)).toEqual([
    long,
    "Short one.",
  ])
  expect(getSkippedLevels("# a\n## b\n#### c\n## d\n### e")).toEqual(["3: h4 after h2"])
})
