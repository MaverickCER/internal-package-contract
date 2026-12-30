import { describe, expect, it } from "vitest"
import { decode, fold } from "../scripts/ambient/fold.mjs"

describe("decode", () => {
  it("reads every escape JavaScript has", () => {
    expect(decode(String.raw`"\n\t\r\b\f\v\0"`)).toBe("\n\t\r\b\f\v\0")
    expect(decode(String.raw`"\x41\u0042\u{43}\u{1F600}"`)).toBe("ABC\u{1F600}")
    expect(decode(String.raw`"\q\\\"\ "`)).toBe('q\\" ')
  })
})

describe("fold", () => {
  it("joins a list with a comma when join is given no separator", () => {
    expect(fold('["a", "b"].join()')).toBe('"a,b"')
    expect(fold('["a", "b"].join("-")')).toBe('"a-b"')
  })

  it("puts concat's arguments together with nothing between", () => {
    expect(fold('"a".concat("b", "c")')).toBe('"abc"')
  })

  it("keeps a dollar, a backtick and a backslash that a template's literal part holds", () => {
    expect(fold("`x${'$'}y`")).toBe('"x$y"')
    expect(fold("`x${'\\\\'}y`")).toBe(String.raw`"x\\y"`)
    expect(fold('`x${"\\u0060"}y`')).toBe('"x`y"')
  })

  it("leaves a key that is not a name in its brackets", () => {
    expect(fold('a["b-c"]')).toBe('a["b-c"]')
    expect(fold('({ ["b-c"]: 1 })')).toBe('({ ["b-c"]: 1 })')
    expect(fold('a["b"]')).toBe("a.b")
  })

  it("follows eight levels of building, and no more", () => {
    const nest = (levels: number): string =>
      levels === 0 ? '"a"' : `[${nest(levels - 1)}].join("")`
    expect(fold(nest(8))).toBe('"a"')
    expect(fold(nest(9))).toBe('["a"].join("")')
  })
})
