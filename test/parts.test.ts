import { describe, expect, it } from "vitest"
import type { CheckDefinitionConfig } from "repo-contract"
import {
  composeCheck,
  getEvidence,
  getAllEvidence,
  getAllPolicies,
  getPolicy,
  createCheckWithEvidence,
  createCheckWithPolicy,
} from "../checks/parts.js"
import { createStandardChecks } from "../checks/standard.js"

const pass = () => Promise.resolve({ outcome: "pass" as const, rationale: "ok" })
const getOther = () => Promise.resolve({ outcome: "fail" as const, rationale: "no" })
const CHECK: CheckDefinitionConfig = {
  run: ["node", "x.mjs"],
  output: { format: "json" },
  timeoutMs: 5,
  policy: pass,
}

describe("a check taken apart", () => {
  it("has an evidence half without the policy and a policy half that is the original", () => {
    expect(getEvidence(CHECK)).toEqual({
      run: ["node", "x.mjs"],
      output: { format: "json" },
      timeoutMs: 5,
    })
    expect("policy" in getEvidence(CHECK)).toBe(false)
    expect(getPolicy(CHECK)).toBe(pass)
  })

  it("is put back together unchanged", () => {
    expect(composeCheck(getEvidence(CHECK), getPolicy(CHECK))).toEqual(CHECK)
  })

  it("keeps the evidence when the policy is replaced", () => {
    const adapted = createCheckWithPolicy(CHECK, getOther)
    expect(adapted.policy).toBe(getOther)
    expect(getEvidence(adapted)).toEqual(getEvidence(CHECK))
  })

  it("keeps the policy, and every field not named, when the evidence is replaced", () => {
    const adapted = createCheckWithEvidence(CHECK, { run: ["node", "y.mjs"] })
    expect(adapted.policy).toBe(pass)
    expect(adapted).toEqual({ ...CHECK, run: ["node", "y.mjs"] })
  })

  it("does not change the check it was given", () => {
    const before = { ...CHECK }
    createCheckWithEvidence(CHECK, { run: "y" })
    createCheckWithPolicy(CHECK, getOther)
    expect(CHECK).toEqual(before)
  })
})

describe("the whole standard taken apart", () => {
  const standard: Record<string, CheckDefinitionConfig> = createStandardChecks({})

  it("splits every check, in order, with nothing lost", () => {
    const evidence = getAllEvidence(standard)
    const policies = getAllPolicies(standard)
    expect(Object.keys(evidence)).toEqual(Object.keys(standard))
    expect(Object.keys(policies)).toEqual(Object.keys(standard))
    for (const id of Object.keys(standard)) {
      expect("policy" in (evidence[id] ?? {})).toBe(false)
      expect(typeof policies[id]).toBe("function")
      expect(composeCheck(evidence[id]!, policies[id]!)).toEqual(standard[id])
    }
  })
})
