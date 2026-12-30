import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createAgentSkillCheck } from "../checks/agent-skill.js"
import { planAddCheck } from "../scripts/recipes/add-check.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const judge = (value: unknown) => createAgentSkillCheck().policy(makeContext(makeJsonResult(value)))
const REPORT = { ok: true, state: "checked", problems: [], stale: [], words: 412, budget: 600 }

describe("createAgentSkillCheck (policy)", () => {
  it("runs the bundled script and asks for JSON", () => {
    const check = createAgentSkillCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-agent-skill\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes a current skill, saying how much of its budget it uses", async () => {
    expect(await judge(REPORT)).toEqual({
      outcome: "pass",
      rationale: "AgentSkill: the skill is current, at 412 of 600 words.",
    })
  })
  it("fails a skill that cannot be written, listing why", async () => {
    expect(await judge({ ...REPORT, state: "invalid", problems: ["a", "b"] })).toEqual({
      outcome: "fail",
      rationale:
        "AgentSkill: the skill cannot be written from docs/skill.json. Fix each problem in that file:\n- a\n- b",
    })
    expect(
      await judge({ ...REPORT, state: "none", problems: ["there is no docs/skill.json"] }),
    ).toEqual({
      outcome: "fail",
      rationale:
        "AgentSkill: the skill cannot be written from docs/skill.json. Fix each problem in that file:\n- there is no docs/skill.json",
    })
  })
  it("does not pass a skill that was never checked, even with nothing to say", async () => {
    expect((await judge({ ...REPORT, state: "none", problems: [] })).outcome).toBe("fail")
  })
  it("fails a checked skill that still has problems, such as being over budget", async () => {
    const over = await judge({ ...REPORT, problems: ["the manual is 700 words"] })
    expect(over.outcome).toBe("fail")
    expect(over.rationale).toContain("- the manual is 700 words")
  })
  it("fails a skill that is not what would be written now, naming the files", async () => {
    expect(await judge({ ...REPORT, stale: ["skills/p/SKILL.md"] })).toEqual({
      outcome: "fail",
      rationale:
        "AgentSkill: skills/p/SKILL.md is not what would be written now. Run `npx internal-package-contract skill` and commit the result.",
    })
    expect((await judge({ ...REPORT, stale: ["a", "b"] })).rationale).toContain("a, b are not what")
  })
  it("fails closed on a run that did not finish, or output that is not the envelope", async () => {
    const stuck = await createAgentSkillCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(stuck.rationale).toBe("check-agent-skill did not run to completion (status: timed_out).")
    const bad = await createAgentSkillCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(bad.rationale).toBe(
      "AgentSkill: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
  })
})

describe("the check's entry script", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "skill-check-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("prints the envelope for a package that has no skill, and writes nothing", () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0" }))
    const script = (createAgentSkillCheck().run as readonly string[])[1] as string
    const result = spawnSync("node", [script], { cwd: dir, encoding: "utf8" })
    const envelope = JSON.parse(result.stdout) as Record<string, unknown>
    expect(envelope).toMatchObject({ ok: true, state: "none", stale: [], words: 0 })
    expect(envelope["problems"]).toHaveLength(1)
    expect(result.status).toBe(0)
  })
})

describe("add check AgentSkill", () => {
  it("names the check and writes no settings, because it reads none", () => {
    const result = planAddCheck({ name: "AgentSkill", packageJson: '{"name": "p"}' })
    expect(result.problems).toEqual([])
    expect(JSON.parse(result.text ?? "{}")).toEqual({
      name: "p",
      "internal-package-contract": { checks: ["AgentSkill"] },
    })
  })
})
