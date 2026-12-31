import { describe, expect, it } from "vitest"
import { getStandardsRegion } from "../scripts/generate/standards.mjs"

/**
 * The "standards" region lists the standard-format documents a package generates (SARIF, OSCAL, CycloneDX, ...)
 * from one source, `docs/surface.json`. Each row names the test that checks the format, and generation fails
 * when that test does not exist, so "validated against the official schema" is something a reader can rerun.
 */
const ENTRY = {
  document: "Findings",
  standard: "OASIS SARIF 2.1.0",
  producedBy: "`buildSarifLog` (`@o/p/build`)",
  checkedAgainst: "The official OASIS schema",
  test: "test/build/sarif.test.ts",
  limits: "Not wired to the CLI.",
}
const getExists = (file: string): boolean => file === "test/build/sarif.test.ts"

describe("getStandardsRegion", () => {
  it("renders one row per document, citing the test that checks it", () => {
    expect(getStandardsRegion({ standards: [ENTRY] }, getExists)).toEqual({
      problems: [],
      markdown: [
        "| Document | Standard | Produced by | Checked against | Test | Limits |",
        "| --- | --- | --- | --- | --- | --- |",
        "| Findings | OASIS SARIF 2.1.0 | `buildSarifLog` (`@o/p/build`) | The official OASIS schema | `test/build/sarif.test.ts` | Not wired to the CLI. |",
      ].join("\n"),
    })
  })

  it("says so when the package generates no standard-format document", () => {
    expect(getStandardsRegion({ standards: [] }, getExists)).toEqual({
      problems: [],
      markdown: "This package generates no standard-format documents.",
    })
  })

  it("fails when the cited test does not exist, so the claim cannot outlive its test", () => {
    expect(
      getStandardsRegion({ standards: [{ ...ENTRY, test: "test/gone.test.ts" }] }, getExists)
        .problems,
    ).toEqual([
      'docs/surface.json standards entry "Findings" cites test "test/gone.test.ts", which is not a file in this package. Fix the path or add the test.',
    ])
  })

  it("asks for every field a row needs", () => {
    const partial: Record<string, string> = Object.fromEntries(
      Object.entries(ENTRY).filter(([key]) => key !== "document" && key !== "limits"),
    )
    expect(
      getStandardsRegion({ standards: [{ ...partial, document: "X", limits: " " }] }, getExists)
        .problems,
    ).toEqual(['docs/surface.json standards entry "X" needs limits. Add each field.'])
    expect(getStandardsRegion({ standards: [partial] }, getExists).problems).toEqual([
      "docs/surface.json standards entry 1 needs document, limits. Add each field.",
    ])
  })

  it("requires a standards list", () => {
    for (const surface of [{}, { standards: {} }, { standards: "SARIF" }]) {
      expect(getStandardsRegion(surface, getExists).problems).toEqual([
        'docs/surface.json needs a "standards" list for the "standards" region: one entry per standard-format document the package generates. Add the list.',
      ])
    }
  })

  it("rejects an entry that is not an object", () => {
    expect(getStandardsRegion({ standards: ["SARIF"] }, getExists).problems).toEqual([
      "docs/surface.json standards entry 1 must be an object. Write it as one.",
    ])
  })

  it("escapes pipes so a cell never splits the table", () => {
    const { markdown } = getStandardsRegion(
      { standards: [{ ...ENTRY, limits: "a | b" }] },
      getExists,
    )
    expect(markdown).toContain("| a \\| b |")
  })

  it("treats a surface that is null or not an object as having no standards list", () => {
    for (const surface of [null, "standards", 5]) {
      expect(getStandardsRegion(surface, getExists).problems).toEqual([
        'docs/surface.json needs a "standards" list for the "standards" region: one entry per standard-format document the package generates. Add the list.',
      ])
    }
  })

  it("rejects a null or array entry as not an object", () => {
    expect(getStandardsRegion({ standards: [null, []] }, getExists).problems).toEqual([
      "docs/surface.json standards entry 1 must be an object. Write it as one.",
      "docs/surface.json standards entry 2 must be an object. Write it as one.",
    ])
  })

  it("names an entry by its position when its document is only whitespace", () => {
    expect(
      getStandardsRegion({ standards: [{ ...ENTRY, document: "  " }] }, getExists).problems,
    ).toEqual(["docs/surface.json standards entry 1 needs document. Add each field."])
  })

  it("rejects a field that spans lines, since a table cell holds one line", () => {
    expect(
      getStandardsRegion({ standards: [{ ...ENTRY, limits: "One.\r\nTwo." }] }, getExists).problems,
    ).toEqual([
      'docs/surface.json standards entry "Findings" has a line break in limits; a table cell holds one line. Write each on one line.',
    ])
  })

  it("names every field that spans lines", () => {
    expect(
      getStandardsRegion({ standards: [{ ...ENTRY, standard: "A\nB", limits: "C\nD" }] }, getExists)
        .problems,
    ).toEqual([
      'docs/surface.json standards entry "Findings" has a line break in standard, limits; a table cell holds one line. Write each on one line.',
    ])
  })
})
