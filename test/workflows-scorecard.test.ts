import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

// The OpenSSF Scorecard rules this repository's own workflows keep, as Scorecard reads them at ossf/scorecard
// c138c5e6: checks/raw/dangerous_workflow.go (an untrusted checkout is an `actions/checkout` ref naming
// github.event.workflow_run or github.event.pull_request in a workflow triggered by workflow_run or
// pull_request_target) and docs/checks.md, Token-Permissions (read-only top-level permissions in every workflow).
const DIR = path.resolve(import.meta.dirname, "../.github/workflows")
type Step = { uses?: string; with?: Record<string, unknown> }
type Workflow = {
  on: string | string[] | Record<string, unknown>
  permissions?: string | Record<string, string>
  jobs: Record<string, { steps?: Step[] }>
}
const WORKFLOWS = readdirSync(DIR)
  .filter((file) => file.endsWith(".yml"))
  .sort()
  .map((file) => ({
    file,
    workflow: parse(readFileSync(path.join(DIR, file), "utf8")) as Workflow,
  }))
const getTriggers = (on: Workflow["on"]): string[] =>
  typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on)

describe("this repository's workflows, as OpenSSF Scorecard reads them", () => {
  it("reads every workflow", () => {
    expect(WORKFLOWS.map(({ file }) => file)).toContain("release.yml")
    expect(WORKFLOWS.length).toBeGreaterThan(10)
  })

  it("starts no workflow on workflow_run or pull_request_target", () => {
    const risky = WORKFLOWS.filter(({ workflow }) =>
      getTriggers(workflow.on).some(
        (name) => name === "workflow_run" || name === "pull_request_target",
      ),
    ).map(({ file }) => file)
    expect(risky).toEqual([])
  })

  it("checks out no ref taken from another run's or a pull request's event", () => {
    const found = WORKFLOWS.flatMap(({ file, workflow }) =>
      Object.values(workflow.jobs).flatMap((job) =>
        (job.steps ?? [])
          .filter(
            (step) =>
              step.uses?.startsWith("actions/checkout@") && typeof step.with?.["ref"] === "string",
          )
          .map((step) => String(step.with?.["ref"]))
          .filter((ref) => /github\.event\.(?:workflow_run|pull_request)/u.test(ref))
          .map((ref) => `${file}: ${ref}`),
      ),
    )
    expect(found).toEqual([])
  })

  it("sets read-only permissions at the top of every workflow", () => {
    const readOnly = (permissions: Workflow["permissions"]): boolean =>
      permissions === "read-all" ||
      (typeof permissions === "object" &&
        Object.values(permissions).every((level) => level === "read" || level === "none"))
    expect(
      WORKFLOWS.filter(({ workflow }) => !readOnly(workflow.permissions)).map(({ file }) => file),
    ).toEqual([])
  })
})
