import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")

interface Job {
  needs?: string | string[]
  permissions?: Record<string, string>
  outputs?: Record<string, string>
  strategy?: { "fail-fast": boolean; matrix: { slice: string } }
  env?: Record<string, string>
  steps?: {
    id?: string
    name?: string
    run?: string
    env?: Record<string, string>
    with?: unknown
  }[]
}
const CI = parse(read(".github/workflows/ci.yml")) as { jobs: Record<string, Job> }
const RELEASE = parse(read(".github/workflows/release.yml")) as {
  jobs: { release: { steps: { name?: string; env?: Record<string, string> }[] } }
}
const getRuns = (job: Job): string[] => (job.steps ?? []).flatMap((step) => step.run ?? [])

describe("the Mutation job in ci.yml", () => {
  const mutation = CI.jobs["mutation"] as Job

  it("runs Mutation and nothing else, in a job of its own", () => {
    expect(getRuns(mutation).some((run) => /--checks Mutation\b/.test(run))).toBe(true)
    for (const [id, job] of Object.entries(CI.jobs)) {
      if (id === "mutation") continue
      const mutates = getRuns(job).some(
        (run) => /--checks\b[^\n]*Mutation/.test(run) || /npm run mutation/.test(run),
      )
      expect(mutates, `job ${id} runs Mutation. Run it only in the mutation job.`).toBe(false)
    }
  })

  it("leaves Mutation out of the contract job, which holds secrets", () => {
    const contract = CI.jobs["contract"] as Job
    const line = getRuns(contract).find((run) => run.includes("npm run contract")) ?? ""
    expect(line).toContain("--skip Mutation")
    expect(JSON.stringify(contract)).toContain("SOCKET_SECURITY_API_KEY")
  })

  it("holds no secret, no token and no write permission", () => {
    expect(mutation.permissions).toEqual({ contents: "read" })
    expect(mutation.env).toBeUndefined()
    // The slice is the one variable a step may set: it is a selector such as "2/14", not a credential.
    expect((mutation.steps ?? []).flatMap((step) => (step.env ? [step.env] : []))).toEqual([
      { IPC_MUTATION_SHARD: "${{ matrix.slice }}" },
    ])
    const text = JSON.stringify(mutation)
    expect(text).not.toMatch(/secrets\./)
    expect(text).not.toMatch(/github\.token/)
    expect(text).toContain('"persist-credentials":false')
  })

  it("runs every slice the plan lists, and one failure does not stop the others", () => {
    const plan = CI.jobs["mutation-plan"] as Job
    expect(mutation.needs).toEqual(["mutation-plan"])
    expect(mutation.strategy).toEqual({
      "fail-fast": false,
      matrix: { slice: "${{ fromJSON(needs.mutation-plan.outputs.slices) }}" },
    })
    expect(plan.outputs).toEqual({ slices: "${{ steps.plan.outputs.slices }}" })
    const step = plan.steps?.find((s) => s.id === "plan")
    expect(step?.run).toBe("node ci/mutation-slices.ts --scope auto")
    expect(getRuns(mutation).join("\n")).toContain("--scope auto")
    expect(plan.permissions).toEqual({ contents: "read" })
    expect(JSON.stringify(plan)).not.toMatch(/secrets\.|github\.token/)
  })

  it("must pass before the status the ruleset requires goes green", () => {
    const selfCheck = CI.jobs["self-check"] as Job
    expect(selfCheck.needs).toEqual([
      "contract",
      "node-floor",
      "node-26",
      "mutation",
      "service-mongodb",
    ])
    expect(getRuns(selfCheck).join("\n")).toContain('"${{ needs.node-floor.result }}" = "success"')
    expect(getRuns(selfCheck).join("\n")).toContain('"${{ needs.mutation.result }}" = "success"')
  })
})

describe("the proof of a passing run in release.yml", () => {
  const gates = RELEASE.jobs.release.steps.find(
    (step) => step.name === "Require a passing contract run on this tree",
  )?.env?.["GATES_JQ"] as string

  const getVerdict = (jobs: { name: string; conclusion: string }[]): string => {
    try {
      return execFileSync("jq", ["-r", gates], {
        input: JSON.stringify({ jobs }),
        encoding: "utf8",
      }).trim()
    } catch (error) {
      throw new Error(
        `jq could not run the release proof: ${error instanceof Error ? error.message : String(error)}. Install jq (https://jqlang.org) and put it on PATH.`,
        { cause: error },
      )
    }
  }

  it("passes when contract and self-check passed", () => {
    expect(
      getVerdict([
        { name: "contract", conclusion: "success" },
        { name: "mutation", conclusion: "failure" },
        { name: "self-check", conclusion: "success" },
      ]),
    ).toBe("pass")
  })

  it("fails when Mutation failed, because self-check then failed", () => {
    expect(
      getVerdict([
        { name: "contract", conclusion: "success" },
        { name: "mutation", conclusion: "failure" },
        { name: "self-check", conclusion: "failure" },
      ]),
    ).toBe("no")
  })

  it("fails when contract did not pass or a gate job was skipped", () => {
    expect(getVerdict([{ name: "contract", conclusion: "failure" }])).toBe("no")
    expect(
      getVerdict([
        { name: "contract", conclusion: "success" },
        { name: "self-check", conclusion: "skipped" },
      ]),
    ).toBe("no")
  })
})
