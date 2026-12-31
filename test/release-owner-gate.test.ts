import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"
import { describe, expect, it } from "vitest"

/**
 * Owner rule: no package goes to 1.0.0 without the owner. The reusable release workflow refuses a version of 1.0.0 or
 * later unless the caller passes the owner-only input, and refuses it before anything is verified or published.
 */
const ROOT = path.resolve(import.meta.dirname, "..")
const WORKFLOW = parse(
  readFileSync(path.join(ROOT, ".github", "workflows", "release-npm-changesets.yml"), "utf8"),
) as {
  on: {
    workflow_call: {
      inputs: Record<string, { type: string; default: unknown; description: string }>
    }
  }
  jobs: Record<
    string,
    {
      needs?: string
      steps: { name?: string; if?: string; run?: string; env?: Record<string, string> }[]
    }
  >
}

const NAME = "Refuse a 1.0.0 or later version the owner has not approved"
const STEPS = WORKFLOW.jobs["build"]?.steps ?? []
const GATE = STEPS.find((step) => step.name === NAME)

describe("the release workflow's 1.0.0 gate", () => {
  it("is an input that defaults to false, so a caller says yes on purpose", () => {
    const input = WORKFLOW.on.workflow_call.inputs["owner-approves-major-1"]
    expect(input?.type).toBe("boolean")
    expect(input?.default).toBe(false)
    expect(input?.description).toMatch(/owner/u)
  })

  it("stops the build job before it verifies or publishes anything", () => {
    const names = STEPS.map((step) => step.name)
    expect(GATE).toBeDefined()
    expect(names.indexOf(NAME)).toBeLessThan(names.indexOf("Verify"))
    expect(names.indexOf(NAME)).toBeGreaterThan(names.indexOf("Is this version already on npm?"))
    expect(WORKFLOW.jobs["publish"]?.needs).toBe("build")
  })

  it("runs only when there is something to publish and the owner has not approved", () => {
    expect(GATE?.if).toBe(
      "steps.info.outputs.should-publish == 'true' && !inputs.owner-approves-major-1",
    )
  })

  const run = (version: string) =>
    spawnSync("bash", ["-c", String(GATE?.run)], {
      env: { PATH: process.env["PATH"] ?? "", VERSION: version },
      encoding: "utf8",
    })

  it.each(["1.0.0", "1.4.2", "2.0.0", "10.1.0"])("fails %s and says what to do", (version) => {
    const result = run(version)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(`Version ${version} needs the owner`)
    expect(result.stdout).toContain("owner-approves-major-1: true")
  })

  it.each(["0.1.0", "0.22.0", "0.9.9-rc.1"])("passes %s", (version) => {
    expect(run(version).status).toBe(0)
  })
})
