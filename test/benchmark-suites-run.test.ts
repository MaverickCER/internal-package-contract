// Every benchmark of this repository's own suites runs once, through the kit's real runSuite, without an error. runSuite
// records a throw inside a benchmark's setup or run as that tier's `error` and carries on, so a suite that loads (see
// benchmark-suites-load.test.ts) can still hold a benchmark that cannot run: a renamed member read from untyped code, a
// fixture the benchmark cannot read, or an input file only an earlier run would have written. Each suite runs at its
// smallest tier with one sample, in its own process, as `npm run benchmark` runs it.
import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"
import { expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const SUITES = readdirSync(path.join(ROOT, "benchmarks"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith("performance-"))
  .map((entry) => `benchmarks/${entry.name}/suite.mjs`)

/** Runs one suite once and prints every error runSuite recorded, as JSON, on stdout. */
const SCRIPT = `
const { runSuite } = await import("./scripts/benchmark/kit/run.mjs")
const suite = (await import(process.argv[1])).default
const results = await runSuite(suite, {
  quick: true,
  tiers: [Math.min(...suite.tiers)],
  sampling: { targetDurationMs: 1, minIterations: 1, maxIterations: 1 },
})
const errors = []
const visit = (value, at) => {
  if (value === null || typeof value !== "object") return
  if (value.error !== null && typeof value.error === "object" && "message" in value.error)
    errors.push(at + ": " + String(value.error.name) + ": " + String(value.error.message))
  for (const [key, inner] of Object.entries(value)) if (key !== "error") visit(inner, at + "." + key)
}
visit(results, "results")
const groups = Object.keys(results.results ?? {}).length
process.stdout.write(JSON.stringify({ groups, errors }))
`

it("finds the suites", () => {
  expect(SUITES.length).toBeGreaterThanOrEqual(3)
})

it.each(SUITES)(
  "%s runs every benchmark once without an error",
  (suite) => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", SCRIPT, `./${suite}`], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 240_000,
    })
    expect(run.stderr).toBe("")
    expect(run.status).toBe(0)
    const { groups, errors } = JSON.parse(run.stdout) as { groups: number; errors: string[] }
    expect(errors, errors.join("\n")).toEqual([])
    // A run that measured nothing would also have no errors.
    expect(groups).toBeGreaterThan(0)
  },
  300_000,
)
