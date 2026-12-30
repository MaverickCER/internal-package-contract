import { describe, expect, it } from "vitest"
import {
  getEntryPointRows,
  getPublishedEntries,
  getSpecifier,
  getToTable,
} from "../scripts/generate/entry-points.mjs"

const PKG = {
  name: "@o/demo",
  exports: {
    ".": "./a.js",
    "./build": "./b.js",
    "./schema/*": "./s/*",
    "./package.json": "./package.json",
  },
}
const getEntry = (over: Record<string, unknown> = {}) => ({
  source: "src/x/",
  environment: "isomorphic",
  tier: "Stable",
  purpose: "does x",
  ...over,
})
const getSurface = (entries: Record<string, unknown>) => ({ entries })

describe("getPublishedEntries / specifier", () => {
  it("lists what a reader can import, without package.json and wildcard patterns", () => {
    expect(getPublishedEntries(PKG.exports)).toEqual([".", "./build"])
  })
  it("writes the import specifier for the root and for a subpath", () => {
    expect(getSpecifier("@o/demo", ".")).toBe("@o/demo")
    expect(getSpecifier("@o/demo", "./build")).toBe("@o/demo/build")
  })
})

describe("getEntryPointRows -- a surface that is not an object with entries", () => {
  const message = ['docs/surface.json needs an "entries" object.']
  it("says what is wrong, and builds no rows, for null, a non-object, no entries or a list of entries", () => {
    for (const bad of [null, "text", 3, {}, { entries: null }, { entries: [] }, { entries: "x" }]) {
      expect(getEntryPointRows(PKG, bad)).toEqual({ problems: message, rows: [] })
    }
  })
})

describe("getEntryPointRows", () => {
  it("builds a header and one row per entry point, in export order", () => {
    const { problems, rows } = getEntryPointRows(
      PKG,
      getSurface({ "./build": getEntry({ purpose: "build" }), ".": getEntry() }),
    )
    expect(problems).toEqual([])
    expect(rows).toEqual([
      ["Export", "Source", "Environment", "Tier", "Purpose"],
      ["`@o/demo`", "`src/x/`", "isomorphic", "Stable", "does x"],
      ["`@o/demo/build`", "`src/x/`", "isomorphic", "Stable", "build"],
    ])
  })
  it("names an exported entry point the source does not describe, and a described one not exported", () => {
    const { problems } = getEntryPointRows(
      PKG,
      getSurface({ ".": getEntry(), "./gone": getEntry() }),
    )
    expect(problems).toEqual([
      'docs/surface.json has no entry for "./build", which package.json exports. Add the entry to it.',
      'docs/surface.json lists "./gone", which package.json does not export. Remove the entry or export it.',
    ])
  })
  it("names the fields an entry lacks, treating blank and non-string values as lacking", () => {
    const { problems, rows } = getEntryPointRows(
      PKG,
      getSurface({ ".": getEntry({ source: "  ", purpose: 3 }), "./build": getEntry() }),
    )
    expect(problems).toEqual(['docs/surface.json entry "." needs source, purpose. Add each field.'])
    expect(rows).toHaveLength(2)
  })
  it("rejects a tier that is not one of the three", () => {
    const { problems } = getEntryPointRows(
      PKG,
      getSurface({ ".": getEntry({ tier: "Beta" }), "./build": getEntry() }),
    )
    expect(problems).toEqual([
      'docs/surface.json entry "." has tier "Beta"; use Stable, Experimental, Internal.',
    ])
  })
  it("asks for an entries object when the source is not shaped like one", () => {
    for (const bad of [null, "x", {}, { entries: null }, { entries: [] }, { entries: "x" }]) {
      expect(getEntryPointRows(PKG, bad).problems).toEqual([
        'docs/surface.json needs an "entries" object.',
      ])
    }
  })
  it("says in the tier header that a 0.x package breaks only in a minor, with a changeset", () => {
    const getHeader = (version?: string) =>
      getEntryPointRows(
        { name: "x", ...(version === undefined ? {} : { version }) },
        getSurface({}),
      ).rows[0]?.[3]
    const zero = "Tier (0.x: a break ships as a minor, with a changeset)"
    expect(getHeader("0.3.1")).toBe(zero)
    expect(getHeader("0.0.1-beta.2")).toBe(zero)
    expect(getHeader("1.0.0")).toBe("Tier")
    expect(getHeader("10.2.0")).toBe("Tier")
    expect(getHeader()).toBe("Tier")
  })

  it("treats a package with no exports as having nothing to describe", () => {
    expect(getEntryPointRows({ name: "x" }, getSurface({})).rows).toEqual([
      ["Export", "Source", "Environment", "Tier", "Purpose"],
    ])
  })
})

describe("getToTable", () => {
  it("writes a Markdown table, escaping a pipe inside a cell", () => {
    expect(
      getToTable([
        ["A", "B"],
        ["x | y", "z"],
      ]),
    ).toBe("| A | B |\n| --- | --- |\n| x \\| y | z |")
  })
})
