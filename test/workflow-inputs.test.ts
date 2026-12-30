import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const FOLDER = path.resolve(import.meta.dirname, "..", ".github", "workflows")
type Input = { description?: string; required?: boolean; default?: unknown; type?: string }
type Workflow = { on?: { workflow_call?: { inputs?: Record<string, Input> } | null } }

const REUSABLE = readdirSync(FOLDER)
  .filter((name) => name.endsWith(".yml"))
  .map((name) => ({
    name,
    inputs: (parse(readFileSync(path.join(FOLDER, name), "utf8")) as Workflow).on?.workflow_call
      ?.inputs,
    callable: (parse(readFileSync(path.join(FOLDER, name), "utf8")) as Workflow).on?.workflow_call,
  }))
  .filter((workflow) => workflow.callable !== undefined)

describe("reusable workflows: every input says what it is and what happens without it", () => {
  it("finds the reusable workflows", () => {
    expect(REUSABLE.map((workflow) => workflow.name)).toContain("benchmark-pr.yml")
    expect(REUSABLE.length).toBeGreaterThanOrEqual(6)
  })

  it.each(REUSABLE.map((workflow) => [workflow.name, workflow] as const))(
    "%s: each input has a description, and an optional one has a default",
    (name, workflow) => {
      const problems = Object.entries(workflow.inputs ?? {}).flatMap(([input, spec]) => [
        ...(spec.description === undefined || spec.description.trim() === ""
          ? [`${input}: add a description`]
          : []),
        ...(spec.required !== true && spec.default === undefined
          ? [`${input}: add a default, or set required: true`]
          : []),
      ])
      expect(problems, `${name}: ${problems.join("; ")}`).toEqual([])
    },
  )
})
