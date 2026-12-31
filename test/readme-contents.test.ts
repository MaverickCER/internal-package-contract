import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const README = readFileSync(path.resolve(import.meta.dirname, "..", "README.md"), "utf8")

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces as hyphens. */
const anchor = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /gu, "-")

describe("README contents", () => {
  it("lists every section, in order, each linked to its heading", () => {
    const headings = [...README.matchAll(/^## (.+)$/gmu)].map((match) => String(match[1]))
    const start = README.indexOf("**Contents:**")
    expect(start, "the README has a **Contents:** line").toBeGreaterThan(-1)
    const line = README.slice(start, README.indexOf("\n\n", start))
    const listed = [...line.matchAll(/\[([^\]]+)\]\(#([^)]+)\)/gu)].map((match) => ({
      text: String(match[1]),
      target: String(match[2]),
    }))
    expect(listed).toEqual(headings.map((heading) => ({ text: heading, target: anchor(heading) })))
  })
})
