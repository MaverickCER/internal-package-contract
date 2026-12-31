// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The documents under template/ ship to every consumer, so their own words follow the family's writing rule: at most
// 25 words a sentence. A consumer's own documents are theirs, and the Prose check does not count their words; this
// test holds only the text this package writes for them. CODE_OF_CONDUCT.md is the Contributor Covenant as written.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { lint } from "markdownlint/sync"
import { describe, expect, it } from "vitest"

const MAX_WORDS = 25
const ROOT = path.resolve(import.meta.dirname, "../template")
const DOCUMENTS = readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter(
    (entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "CODE_OF_CONDUCT.md",
  )
  .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
  .sort()

/** A list item or a numbered step starts a paragraph of its own. */
const ITEM = /^\s*(?:[-*]|\d+\.)\s+/u

/**
 * @param markdown - a document.
 * @returns each sentence of its prose, with code fences, comments, tables, headings and images left out, code spans
 * read as one word, link text kept, and a sentence wrapped over several lines read whole.
 */
export function getSentences(markdown: string): string[] {
  const paragraphs: string[] = []
  let current: string[] = []
  const flush = () => {
    if (current.length > 0) paragraphs.push(current.join(" "))
    current = []
  }
  const text = markdown
    .replaceAll(/```[\s\S]*?```/gu, "")
    .split("<!--")
    .map((piece, index) => (index === 0 ? piece : piece.slice(piece.indexOf("-->") + 3)))
    .join("")
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("|") || line.startsWith("#")) {
      flush()
      continue
    }
    if (ITEM.test(line)) {
      flush()
      current.push(line.replace(ITEM, ""))
      continue
    }
    current.push(line.trim())
  }
  flush()
  return paragraphs
    .map((paragraph) =>
      paragraph
        .replaceAll(/!\[[^\]]*\]\([^)]*\)/gu, "")
        .replaceAll(/`[^`]*`/gu, "X")
        .replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .replaceAll(/[*_>]/gu, ""),
    )
    .flatMap((paragraph) => paragraph.split(/(?<=[.!?])\s+/u))
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "")
}

describe("sentences", () => {
  it("reads a sentence wrapped over lines whole, and starts a new one at each list item", () => {
    expect(
      getSentences(
        "One two\nthree. Four.\n- Five `six seven`\n- [Eight](x) nine.\n\n```\nten.\n```\n",
      ),
    ).toEqual(["One two three.", "Four.", "Five X", "Eight nine."])
  })
})

describe("the documents template/ ships", () => {
  it("are found", () => {
    expect(DOCUMENTS).toContain(path.join("package", "RELEASING.md"))
    expect(DOCUMENTS.length).toBeGreaterThan(10)
  })

  it.each(DOCUMENTS)(`%s keeps every sentence to ${String(MAX_WORDS)} words or fewer`, (file) => {
    const long = getSentences(readFileSync(path.join(ROOT, file), "utf8"))
      .map((sentence) => ({ words: sentence.split(/\s+/u).length, sentence }))
      .filter(({ words }) => words > MAX_WORDS)
    expect(
      long,
      `Split each sentence in template/${file} into sentences of at most ${String(MAX_WORDS)} words.`,
    ).toEqual([])
  })

  // markdownlint's MD034, the rule a consumer's own lint applies to these files once they are copied in.
  it.each(DOCUMENTS)("%s writes every URL as a link or in angle brackets (MD034)", (file) => {
    const result = lint({
      strings: { [file]: readFileSync(path.join(ROOT, file), "utf8") },
      config: { default: false, MD034: true },
    })
    expect(
      (result[file] ?? []).map(
        (error) => `line ${String(error.lineNumber)}: ${error.errorContext ?? ""}`,
      ),
      `Write each bare URL in template/${file} as <https://…> or [text](https://…).`,
    ).toEqual([])
  })
})
