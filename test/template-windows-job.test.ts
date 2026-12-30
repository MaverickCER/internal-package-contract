import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

type Job = {
  "runs-on"?: string
  needs?: string | string[]
  steps?: { run?: string; uses?: string }[]
}
const WORKFLOW = parse(
  readFileSync(path.resolve(import.meta.dirname, "../template/contract.yml"), "utf8"),
) as { jobs: Record<string, Job> }

describe("the scaffolded contract workflow runs the contract on Windows", () => {
  const job = WORKFLOW.jobs["windows"]

  it("has one Windows job that runs the contract", () => {
    expect(job?.["runs-on"]).toBe("windows-latest")
    const commands = (job?.steps ?? []).flatMap((step) =>
      step.run === undefined ? [] : [step.run],
    )
    expect(commands).toContain("npm ci")
    expect(commands.some((command) => command.startsWith("npm run contract"))).toBe(true)
  })

  it("leaves out only the slow, browser and token checks and GithubActions, and names them", () => {
    const command = (job?.steps ?? []).find((step) => step.run?.startsWith("npm run contract"))?.run
    expect(command).toContain("--skip Mutation,Accessibility,SecuritySocket,GithubActions")
  })

  it("leaves GithubActions to the Linux contract job, which runs it with the runner's shellcheck", () => {
    // GitHub's Windows image has no shellcheck, and GithubActions fails without one; the Ubuntu image has it.
    const contract = (WORKFLOW.jobs["contract"]?.steps ?? []).find((step) =>
      step.run?.startsWith("npm run contract"),
    )?.run
    expect(WORKFLOW.jobs["contract"]?.["runs-on"]).toBe("ubuntu-latest")
    expect(contract).toBeDefined()
    expect(contract).not.toMatch(/--skip\b/u)
    expect(contract).not.toContain("GithubActions")
  })

  it("is one of the jobs the `required` job waits for", () => {
    const needs = WORKFLOW.jobs["required"]?.needs
    expect(Array.isArray(needs) ? needs : [needs]).toContain("windows")
  })
})
