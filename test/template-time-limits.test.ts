// GitHub lets a job run for 360 minutes when it sets no limit, so one hung step holds a runner for six hours. Every
// scaffolded job that runs on a runner sets its own.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const TEMPLATE = path.resolve(import.meta.dirname, "../template")
const MANAGED = path.join(TEMPLATE, "package/.github/workflows")
const FILES = [
  path.join(TEMPLATE, "contract.yml"),
  path.join(TEMPLATE, "release.yml"),
  ...readdirSync(MANAGED).map((name) => path.join(MANAGED, name)),
]

type Job = { "runs-on"?: string; "timeout-minutes"?: number }

const jobs = FILES.flatMap((file) =>
  Object.entries((parse(readFileSync(file, "utf8")) as { jobs: Record<string, Job> }).jobs).map(
    ([name, job]) => ({ id: `${path.basename(file)}:${name}`, job }),
  ),
)

describe("the scaffolded workflows' time limits", () => {
  it("limits every job that runs on a runner to under GitHub's 360 minutes", () => {
    const running = jobs.filter(({ job }) => job["runs-on"] !== undefined)
    expect(running.length).toBeGreaterThan(8)
    const unlimited = running.filter(({ job }) => {
      const limit = job["timeout-minutes"]
      return typeof limit !== "number" || limit <= 0 || limit >= 360
    })
    expect(unlimited.map(({ id }) => id)).toEqual([])
  })
})
