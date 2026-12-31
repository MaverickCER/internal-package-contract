import { describe, expect, it } from "vitest"
import type { CheckDefinitionConfig } from "repo-contract"
import { addOptionalChecks } from "../checks/optional.js"
import { createCheckWithEvidence } from "../checks/parts.js"
import { createStandardChecks } from "../checks/standard.js"

const IDS = Object.keys(createStandardChecks({}))
const MINE: CheckDefinitionConfig = {
  run: ["my-lint"],
  policy: () => ({ outcome: "pass", rationale: "Mine: passes." }),
}

describe("replacing a check by its name", () => {
  it("takes the consumer's check and keeps the schedule position", () => {
    const checks = { ...createStandardChecks({}), Lint: MINE }
    expect(Object.keys(checks)).toEqual(IDS)
    expect(checks.Lint).toBe(MINE)
    expect(checks.Format).toBeDefined()
  })

  it("leaves every other check as the standard builds it", () => {
    const own = { ...createStandardChecks({}), Lint: MINE }
    const standard = createStandardChecks({})
    for (const id of IDS.filter((name) => name !== "Lint")) {
      const mineById = own[id as keyof typeof own]
      const standardById = standard[id as keyof typeof standard]
      expect(Object.keys(mineById), id).toEqual(Object.keys(standardById))
      expect(mineById.run, id).toEqual(standardById.run)
    }
  })

  it("keeps a wait that names the replaced check", () => {
    const checks = { ...createStandardChecks({}), Tests: MINE }
    expect(checks.Coverage.dependsOn).toEqual(["Tests"])
  })

  it("keeps one half of a check when only the other is replaced", () => {
    const standard = createStandardChecks({})
    const swapped = createCheckWithEvidence(standard.Lint, { run: ["my-lint"] })
    expect(swapped.run).toEqual(["my-lint"])
    expect(swapped.policy).toBe(standard.Lint.policy)
  })

  it("adds a check of its own under a new name before Mutation", () => {
    const merged = addOptionalChecks<CheckDefinitionConfig>(
      { ...createStandardChecks({}), Mine: MINE },
      { Extra: MINE },
    )
    const order = Object.keys(merged)
    expect(order.at(-1)).toBe("Mutation")
    expect(order.indexOf("Extra")).toBe(order.length - 2)
    expect(order).toContain("Mine")
  })
})
