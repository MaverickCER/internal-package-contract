// Each of this repository's own benchmark suites loads and passes defineSuite, as `npm run benchmark` loads it. A
// renamed import or a sentence the report could not print fails here, not first in the benchmark job.
import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"
import { expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const SUITES = readdirSync(path.join(ROOT, "benchmarks"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith("performance-"))
  .map((entry) => `benchmarks/${entry.name}/suite.mjs`)

it("finds the suites", () => {
  expect(SUITES.length).toBeGreaterThanOrEqual(3)
})

it.each(SUITES)("%s loads and is a valid suite", (suite) => {
  const run = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `try { await import(${JSON.stringify(`./${suite}`)}) } catch (error) { console.error(error.problems ? error.problems.join("\\n") : error.message); process.exit(1) }`,
    ],
    { cwd: ROOT, encoding: "utf8", timeout: 180_000 },
  )
  expect(run.stderr).toBe("")
  expect(run.status).toBe(0)
})
