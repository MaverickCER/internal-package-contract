import { describe, expect, it } from "vitest"
import { restructurePage } from "../config/typedoc-a11y-landmarks.mjs"
import { getIsWindowsReservedName } from "../security/files/windows-reserved-names.js"
import { listRemoteReferences } from "../security/llm/llm.js"
import { getWithoutTrailing } from "../security/trailing.js"

const LONG = 200_000

/** The time `run` takes, in milliseconds. Quadratic work on LONG characters takes many seconds; one pass takes few ms. */
function getTime(run: () => unknown): number {
  const start = performance.now()
  run()
  return performance.now() - start
}

describe("getWithoutTrailing", () => {
  it.each([
    ["https://a.example//", "/", "https://a.example"],
    ["https://a.example/x", "/", "https://a.example/x"],
    ["CON. . ", ". ", "CON"],
    ["///", "/", ""],
    ["", "/", ""],
    ["a/", "", "a/"],
  ])("drops the end of %j that is made of %j", (text, characters, wanted) => {
    expect(getWithoutTrailing(text, characters)).toBe(wanted)
  })
})

describe("hostile text costs one pass", () => {
  const BUDGET_MS = 1_500

  it("a long run that is not at the end", () => {
    expect(getTime(() => getWithoutTrailing(`${"/".repeat(LONG)}a`, "/"))).toBeLessThan(BUDGET_MS)
    const name = `con${" ".repeat(LONG)}x`
    expect(getTime(() => getIsWindowsReservedName(name))).toBeLessThan(BUDGET_MS)
    expect(getIsWindowsReservedName(name)).toBe(false)
  })

  it("text full of tags that never close", () => {
    for (const start of ["<", "<style"])
      expect(getTime(() => listRemoteReferences(start.repeat(LONG)))).toBeLessThan(BUDGET_MS)
  })

  it("a page full of headings that never close", () => {
    const frame =
      '<div class="col-content"></div><div class="col-sidebar"></div><div class="site-menu"></div>'
    for (const open of ["<h1 ", "<h1>a"])
      expect(getTime(() => restructurePage(frame + open.repeat(LONG)))).toBeLessThan(BUDGET_MS)
  })
})

describe("listRemoteReferences", () => {
  it("reads every tag and every style block, whatever its letter case, and nothing outside them", () => {
    expect(
      listRemoteReferences(
        'a > b <STYLE>p{background:url(//evil.invalid/a)}</STYLE> <i></i><img src="https://evil.invalid/b">',
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("url(//evil.invalid"),
        expect.stringContaining('src="https://evil.invalid'),
      ]),
    )
    expect(listRemoteReferences("&lt;img src=https://evil.invalid/b&gt; <style>p{}")).toEqual([])
  })
})
