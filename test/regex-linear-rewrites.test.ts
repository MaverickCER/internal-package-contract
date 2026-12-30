// The patterns rewritten to run in linear time (ASVS 5.0 1.3.12) read every line as the patterns they replace did.
// Each case runs the old pattern and the new reading over every string of up to 6 characters from an alphabet of the
// characters that matter to it, plus 2,000 longer strings from a fixed seed.
import { describe, expect, it } from "vitest"

import {
  getIsSpaceOrTab,
  getIsWhiteSpace,
  getWithoutClosingHashes,
} from "../scripts/markdown-heading.mjs"

/** Every string of `alphabet` up to `length` characters, then `extra` longer ones from a fixed seed. */
function* getStrings(alphabet: string, length = 6, extra = 2000): Generator<string> {
  let layer = [""]
  yield ""
  for (let size = 1; size <= length; size += 1) {
    layer = layer.flatMap((prefix) => [...alphabet].map((character) => prefix + character))
    yield* layer
  }
  let seed = 7
  for (let index = 0; index < extra; index += 1) {
    let text = ""
    const size = 7 + (index % 30)
    for (let at = 0; at < size; at += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648
      text += alphabet.charAt(seed % alphabet.length)
    }
    yield text
  }
}

/** The captures of a match, or null. */
const getGroups = (match: RegExpExecArray | null) => (match === null ? null : [...match])

describe("patterns rewritten to run in linear time", () => {
  it("reads a needs list item as the lazy pattern did, unless the item is only space", () => {
    const old = /^ {6,}- *(.+?)\s*$/
    const now = /^ {6,}- *([^ ](?:.*\S)?)\s*$/
    for (const text of getStrings(" -a\t", 5)) {
      const line = `      ${text}`
      const before = old.exec(line)
      if (before !== null && before[1]?.trim() === "") continue
      expect(now.exec(line)?.[1], JSON.stringify(line)).toBe(before?.[1])
    }
  })

  it("reads a changeset bump line as before, and a key with space before its colon as YAML does", () => {
    const old = /^\s*["']?([^"':]+)["']?\s*:\s*(major|minor|patch)\s*$/
    const now = /^\s*["']?([^"':\s](?:[^"':]*[^"':\s])?)["']?\s*:\s*(major|minor|patch)\s*$/
    for (const text of getStrings(" p'\":", 5)) {
      for (const line of [`${text}minor`, `${text} minor `]) {
        const before = old.exec(line)
        const after = now.exec(line)
        if (before !== null && before[1]?.trim() !== before[1]) {
          // The old name kept the space before the colon, so it never equalled a package name.
          if (after !== null) expect(after[1]).toBe(before[1]?.trim())
          continue
        }
        expect(getGroups(after), JSON.stringify(line)).toEqual(getGroups(before))
      }
    }
  })

  it("reads an engines list item as the lazy pattern did, unless the item is only space", () => {
    const old = /^\s*-\s*(.+?)\s*$/
    const now = /^\s*-\s*(\S(?:.*\S)?)\s*$/
    for (const line of getStrings(' -2\t"', 6)) {
      const before = old.exec(line)
      if (before !== null && before[1]?.trim() === "") continue
      expect(now.exec(line)?.[1], JSON.stringify(line)).toBe(before?.[1])
    }
  })

  it("finds the same relative imports as the patterns with a quantifier on each side of a gap", () => {
    const pairs = [
      [
        /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']*)["']/g,
        /(?:\bfrom|\bimport(?:\s*\()?|\brequire\s*\()\s*["'](\.{1,2}\/[^"']*)["']/g,
      ],
      [
        /\b(?:from|import\s*\(?)\s*["'](\.{1,2}\/[^"']+)["']/g,
        /\b(?:from|import(?:\s*\()?)\s*["'](\.{1,2}\/[^"']+)["']/g,
      ],
    ] as const
    for (const [old, now] of pairs) {
      for (const tail of getStrings(' ("./', 5)) {
        for (const head of ["import", "from", "require", "x import"]) {
          const text = `${head}${tail}a"`
          const before = [...text.matchAll(old)].map((match) => match[1])
          expect(
            [...text.matchAll(now)].map((match) => match[1]),
            JSON.stringify(text),
          ).toEqual(before)
        }
      }
    }
  })

  it("finds the same trailing source map comment", () => {
    const old = /\n\/\/# sourceMappingURL=[^\n]*\s*$/
    const now = /\n\/\/# sourceMappingURL=[^\n]*(?:\n\s*)?$/
    for (const tail of getStrings("a \n\r", 6)) {
      const text = `x\n//# sourceMappingURL=${tail}`
      expect(getGroups(now.exec(text)), JSON.stringify(text)).toEqual(getGroups(old.exec(text)))
    }
  })

  it("reads an ATX heading's text as the lazy patterns did, unless it is only space", () => {
    const cases = [
      [
        /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/,
        /^ {0,3}(#{1,6})[ \t]+([^ \t].*)$/,
        getIsSpaceOrTab,
      ],
      [/^(#{1,6})\s+(.+?)\s*#*\s*$/, /^(#{1,6})\s+(\S.*)$/, getIsWhiteSpace],
    ] as const
    for (const [old, now, isBlank] of cases) {
      for (const text of getStrings(" #a\t\u00a0", 6)) {
        const line = `## ${text}`
        const before = old.exec(line)
        if (before !== null && before[2]?.trim() === "") continue
        const after = now.exec(line)
        const read =
          after === null ? null : [after[1], getWithoutClosingHashes(String(after[2]), isBlank)]
        expect(read, JSON.stringify(line)).toEqual(before === null ? null : [before[1], before[2]])
      }
    }
  })

  it("keeps a heading's first character, and cuts space, closing hashes and space, in that order", () => {
    expect(getWithoutClosingHashes("a ## ", getIsSpaceOrTab)).toBe("a")
    expect(getWithoutClosingHashes("a##", getIsSpaceOrTab)).toBe("a")
    expect(getWithoutClosingHashes("###", getIsSpaceOrTab)).toBe("#")
    expect(getWithoutClosingHashes("a # b", getIsSpaceOrTab)).toBe("a # b")
    expect(getWithoutClosingHashes("a\u00a0#", getIsWhiteSpace)).toBe("a")
    expect(getWithoutClosingHashes("a\u00a0#", getIsSpaceOrTab)).toBe("a\u00a0")
    expect(getIsSpaceOrTab("\t")).toBe(true)
    expect(getIsSpaceOrTab("\n")).toBe(false)
    expect(getIsWhiteSpace("\u3000")).toBe(true)
    expect(getIsWhiteSpace("ab")).toBe(false)
    expect(getIsWhiteSpace("a ")).toBe(false)
    expect(getIsWhiteSpace(" a")).toBe(false)
    // The first character stays even when the text is nothing but space.
    expect(getWithoutClosingHashes("  ", getIsSpaceOrTab)).toBe(" ")
    expect(getWithoutClosingHashes(" ##", getIsSpaceOrTab)).toBe(" ")
  })

  it("reads a comment line's text as the lazy pattern did", () => {
    const old = /^(?:\/\/+|\/\*+|\*+\/?|<!--)\s?([\s\S]*?)(?:\*\/|-->)?$/
    const mark = /^(?:\/\/+|\/\*+|\*+\/?|<!--)/
    const getTextOf = (rest: string) => {
      const text = /^\s/.test(rest) ? rest.slice(1) : rest
      if (text.endsWith("*/")) return text.slice(0, -2)
      return text.endsWith("-->") ? text.slice(0, -3) : text
    }
    for (const line of getStrings("/* a->!<", 6)) {
      const found = mark.exec(line)
      const now = found === null ? null : getTextOf(line.slice(found[0].length))
      expect(now, JSON.stringify(line)).toBe(old.exec(line)?.[1] ?? null)
    }
  })
})
