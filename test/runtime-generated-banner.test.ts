import { describe, expect, it } from "vitest"
import { createGeneratedBanner } from "../runtime/generated-banner.js"

// Built inside each test: mutation testing can only attribute a mutant to a test when the code runs during it.
const make = () =>
  createGeneratedBanner(() => ({
    product: "demo-pkg",
    guideUrl: "https://example.test/demo-pkg/GUIDE.md",
    cliCommand: "npx demo-pkg",
    reportRegenerateHint: "Re-run the script that calls the generators.",
  }))

describe("formatGeneratedBanner", () => {
  it("renders the exact ts-comment form by default and when asked", () => {
    const { formatGeneratedBanner } = make()
    const expected = "// GENERATED FILE -- do not edit by hand. Run `npx demo-pkg` to regenerate."
    expect(formatGeneratedBanner()).toBe(expected)
    expect(formatGeneratedBanner("ts")).toBe(expected)
  })
  it("renders the exact markdown-comment form", () => {
    const { formatGeneratedBanner } = make()
    expect(formatGeneratedBanner("markdown")).toBe(
      "<!-- GENERATED FILE -- do not edit by hand. Run `npx demo-pkg` to regenerate. -->",
    )
  })
  it("lets a caller name the command that really regenerates the file", () => {
    const { formatGeneratedBanner } = make()
    expect(formatGeneratedBanner("markdown", "Run the thing.")).toBe(
      "<!-- GENERATED FILE -- do not edit by hand. Run the thing. -->",
    )
    expect(formatGeneratedBanner("ts", "Run the thing.")).toBe(
      "// GENERATED FILE -- do not edit by hand. Run the thing.",
    )
  })
  it("names the package's own command, not another's", () => {
    const other = createGeneratedBanner(() => ({
      product: "other",
      guideUrl: "u",
      cliCommand: "npx other",
      reportRegenerateHint: "h",
    }))
    expect(other.formatGeneratedBanner()).toBe(
      "// GENERATED FILE -- do not edit by hand. Run `npx other` to regenerate.",
    )
  })
})

describe("getIsGeneratedFile", () => {
  it("recognizes both banner formats on the first line, with any regeneration hint", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    expect(getIsGeneratedFile(`${formatGeneratedBanner("ts")}\nrest of file`)).toBe(true)
    expect(getIsGeneratedFile(`${formatGeneratedBanner("markdown")}\nrest of file`)).toBe(true)
    expect(getIsGeneratedFile(`${formatGeneratedBanner("markdown", "Run the thing.")}\n# T`)).toBe(
      true,
    )
    expect(getIsGeneratedFile(`${formatGeneratedBanner("ts", "Run the thing.")}\nexport {}`)).toBe(
      true,
    )
  })
  it("accepts an indented marker, and a marker that opens either kind of comment", () => {
    const { getIsGeneratedFile } = make()
    expect(getIsGeneratedFile("  \t// GENERATED FILE -- do not edit by hand. x")).toBe(true)
    expect(getIsGeneratedFile("<!-- GENERATED FILE -- do not edit by hand. x -->")).toBe(true)
  })
  it("does not take code or prose that only quotes the marker for a generated file", () => {
    const { getIsGeneratedFile } = make()
    expect(getIsGeneratedFile('const note = "GENERATED FILE -- do not edit by hand."')).toBe(false)
    expect(getIsGeneratedFile("// this is not a GENERATED FILE -- do not edit by hand.")).toBe(
      false,
    )
    expect(getIsGeneratedFile("# GENERATED FILE -- do not edit by hand.")).toBe(false)
    expect(getIsGeneratedFile("<!-- see GENERATED FILE -- do not edit by hand. -->")).toBe(false)
  })
  it("still recognizes the banner pushed off line one by a shebang, pragma or license header", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    const content = `#!/usr/bin/env node\n"use strict"\n// Copyright\n${formatGeneratedBanner("ts")}\nreal content`
    expect(getIsGeneratedFile(content)).toBe(true)
  })
  it("ignores blank lines when counting how far down to look", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    expect(getIsGeneratedFile(`\n\n\n${formatGeneratedBanner("ts")}`)).toBe(true)
  })
  it("does not count a whitespace-only line as one of the first 20 non-empty lines", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    const padding = Array.from({ length: 20 }, () => "   ").join("\n")
    expect(getIsGeneratedFile(`${padding}\n${formatGeneratedBanner("ts")}`)).toBe(true)
  })
  it("recognizes a banner on the twentieth non-empty line and not the twenty-first", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    const getLines = (count: number) => Array.from({ length: count }, (_, i) => `line ${String(i)}`)
    expect(getIsGeneratedFile([...getLines(19), formatGeneratedBanner("ts")].join("\n"))).toBe(true)
    expect(getIsGeneratedFile([...getLines(20), formatGeneratedBanner("ts")].join("\n"))).toBe(
      false,
    )
  })
  it("reads a banner on the last line even without a trailing newline, and under Windows line endings", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    expect(getIsGeneratedFile(`first\nsecond\n${formatGeneratedBanner("ts")}`)).toBe(true)
    expect(getIsGeneratedFile(`first\r\n\r\n${formatGeneratedBanner("ts")}\r\nrest`)).toBe(true)
  })
  it("answers from the top of a very long file without needing the rest", () => {
    const { formatGeneratedBanner, getIsGeneratedFile } = make()
    const tail = "x\n".repeat(200_000)
    expect(getIsGeneratedFile(`${formatGeneratedBanner("ts")}\n${tail}`)).toBe(true)
    expect(getIsGeneratedFile(tail)).toBe(false)
  })
  it("needs the whole marker, not just its first words", () => {
    const { getIsGeneratedFile } = make()
    expect(getIsGeneratedFile("// GENERATED FILE")).toBe(false)
    expect(getIsGeneratedFile("// GENERATED FILE -- see the docs")).toBe(false)
    expect(getIsGeneratedFile("// GENERATED FILES -- do not edit by hand.")).toBe(false)
    expect(getIsGeneratedFile("<!-- GENERATED FILE -->")).toBe(false)
    expect(getIsGeneratedFile("// GENERATED FILE -- do not edit by hand")).toBe(true)
  })
  it("returns false for hand-written and empty content", () => {
    const { getIsGeneratedFile } = make()
    expect(getIsGeneratedFile("export const x = 1\n")).toBe(false)
    expect(getIsGeneratedFile("# hand written")).toBe(false)
    expect(getIsGeneratedFile("")).toBe(false)
  })
})

describe("formatEvidenceDisclaimer", () => {
  it("returns the exact disclaimer text, the same for every package", () => {
    const { formatEvidenceDisclaimer } = make()
    const text =
      "Machine-generated engineering artifact assembled from statically-provable code facts and author-declared documentation. It can support a security, privacy, or compliance review. It does not itself establish compliance with any standard."
    expect(formatEvidenceDisclaimer()).toBe(text)
  })
})

describe("formatEvidenceProjectionNote", () => {
  const concept =
    "Projected from demo-pkg's Evidence Model (https://example.test/demo-pkg/GUIDE.md), the same source every other generated artifact draws from."
  it("returns just the concept sentence when no path is given", () => {
    const { formatEvidenceProjectionNote } = make()
    expect(formatEvidenceProjectionNote()).toBe(concept)
  })
  it("appends the concrete path when one is given", () => {
    const { formatEvidenceProjectionNote } = make()
    expect(formatEvidenceProjectionNote("docs/demo.evidence.json")).toBe(
      `${concept} This run also wrote it to \`docs/demo.evidence.json\`.`,
    )
  })
})

describe("reportRegenerateHint", () => {
  it("is the package's own sentence", () => {
    expect(make().reportRegenerateHint()).toBe("Re-run the script that calls the generators.")
  })
})
