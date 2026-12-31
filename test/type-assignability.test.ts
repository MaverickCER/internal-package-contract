import { describe, expect, it } from "vitest"
import { getContainsWholeWord, getIsWordChar } from "../scripts/api-contract/type-assignability.js"

describe("getIsWordChar()", () => {
  it("accepts letters, digits and underscore, and nothing else", () => {
    for (const char of ["a", "z", "A", "Z", "0", "9", "_"])
      expect(getIsWordChar(char), char).toBe(true)
    for (const char of ["-", " ", "<", "$", "é", "", "ab"])
      expect(getIsWordChar(char), char).toBe(false)
  })

  it("treats the characters just outside each range as non-word", () => {
    for (const char of ["`", "{", "@", "[", "/", ":"]) expect(getIsWordChar(char), char).toBe(false)
  })
})

describe("getContainsWholeWord()", () => {
  it("finds a word standing on its own, at either end or between punctuation", () => {
    expect(getContainsWholeWord("T", "T")).toBe(true)
    expect(getContainsWholeWord("Array<T>", "T")).toBe(true)
    expect(getContainsWholeWord("T | null", "T")).toBe(true)
    expect(getContainsWholeWord("(a: T, b: U)", "U")).toBe(true)
  })

  it("does not find it inside a longer identifier", () => {
    expect(getContainsWholeWord("Type", "T")).toBe(false)
    expect(getContainsWholeWord("MyT", "T")).toBe(false)
    expect(getContainsWholeWord("T_1", "T")).toBe(false)
    expect(getContainsWholeWord("T2", "T")).toBe(false)
  })

  it("keeps looking past an embedded match to a later whole-word one", () => {
    expect(getContainsWholeWord("Tx T", "T")).toBe(true)
    expect(getContainsWholeWord("xT xT", "T")).toBe(false)
  })

  it("never matches the empty word", () => {
    expect(getContainsWholeWord("anything", "")).toBe(false)
  })
})
