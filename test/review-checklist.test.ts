import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { OPTIONAL_CHECKS } from "../checks/optional.js"
import { createStandardChecks } from "../checks/standard.js"
import { findRegions } from "../scripts/generate/regions.mjs"
import { RUBRIC, reviewChecklistRegion } from "../scripts/review/rubric.mjs"

const KNOWN = new Set([...Object.keys(createStandardChecks({})), ...Object.keys(OPTIONAL_CHECKS)])
const TEMPLATE = readFileSync(
  path.resolve(import.meta.dirname, "../template/package/CODE_REVIEW.md"),
  "utf8",
)

describe("the review checklist", () => {
  it("asks sixteen questions, each named once", () => {
    expect(RUBRIC).toHaveLength(16)
    expect(new Set(RUBRIC.map((dimension) => dimension.id)).size).toBe(16)
  })

  it("names only checks the standard or the optional list defines", () => {
    const unknown = RUBRIC.flatMap(({ id, checks }) =>
      checks.filter((name) => !KNOWN.has(name)).map((name) => `${id}: ${name}`),
    )
    expect(unknown).toEqual([])
  })

  it("lists every dimension with its checks, or says no check answers it", () => {
    const { markdown, problems } = reviewChecklistRegion()
    expect(problems).toEqual([])
    const lines = markdown.split("\n")
    expect(lines).toHaveLength(16)
    for (const [index, dimension] of RUBRIC.entries()) {
      expect(lines[index]).toContain(`**${dimension.title}**`)
      expect(lines[index]).toContain(dimension.question)
      expect(lines[index]).toContain(dimension.judge)
      if (dimension.checks.length === 0) expect(lines[index]).toContain("No check answers this.")
      for (const name of dimension.checks) expect(lines[index]).toContain(`\`${name}\``)
    }
  })

  it("is what the packaged CODE_REVIEW.md holds, so review and the contract ask the same questions", () => {
    const { regions } = findRegions(TEMPLATE)
    const region = regions.find((candidate) => candidate.name === "review-checklist")
    expect(region).toBeDefined()
    expect(TEMPLATE.slice(region?.start, region?.end).trim()).toBe(reviewChecklistRegion().markdown)
  })
})
