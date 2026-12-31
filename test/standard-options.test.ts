// The options each standard check is built with: which script it runs, what it says when the script is missing, what
// the script must leave unchanged, and which checks run alone.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createStandardChecks } from "../checks/standard.js"
import { makeContext, makeResult } from "./support.js"

/** Built inside each test, not while the file is collected: a mutation run credits only what a test itself calls. */
const getChecks = () => createStandardChecks({})

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-standard-options-"))
  writeFileSync(path.join(cwd, "package.json"), "{}")
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

describe("the checks that run one of the package's own scripts", () => {
  it.each([
    ["ApiDocs", "docs:api", "API docs"],
    ["ReadmeExample", "verify:readme-example", "README example freshness"],
    ["Size", "size", "Size"],
  ] as const)("%s runs %s, and does not apply without it", async (id, script, label) => {
    const checks = getChecks()
    expect(checks[id].run).toEqual(["npm", "--loglevel=silent", "run", script])
    expect(await checks[id].policy(makeContext(makeResult()))).toEqual({
      outcome: "pass",
      rationale: `${label}: no \`${script}\` npm script, so it does not apply to this package.`,
    })
  })

  it.each([
    ["ApiDocsReport", "docs:api:report", "API docs report", "docs/api-report"],
    ["Schema", "schema", "Schema", "schemas"],
  ] as const)("%s runs %s and watches what it writes", async (id, script, label, watched) => {
    const checks = getChecks()
    const run = checks[id].run as readonly string[]
    expect(run.map((part) => path.basename(part))).toEqual([
      "node",
      "run-generated.mjs",
      script,
      path.basename(watched),
    ])
    expect(run.at(-1)).toBe(watched)
    expect((await checks[id].policy(makeContext(makeResult()))).rationale).toBe(
      `${label}: no \`${script}\` npm script, so it does not apply to this package.`,
    )
  })

  it("Build fails without a build script", async () => {
    const checks = getChecks()
    expect(checks.Build.run).toEqual(["npm", "--loglevel=silent", "run", "build"])
    expect(await checks.Build.policy(makeContext(makeResult()))).toEqual({
      outcome: "fail",
      rationale:
        "Build: the consumer defines no `build` npm script. Add one so this can be verified.",
    })
  })
})

it("Format checks every file with Prettier and changes none", () => {
  expect(getChecks().Format.run).toEqual(["prettier", "--check", "."])
})

it("runs the build, the tests and the mutation run alone, and nothing else", () => {
  const alone = Object.entries(getChecks()).filter(
    ([, check]) => (check as { isolated?: boolean }).isolated === true,
  )
  expect(alone.map(([id]) => id)).toEqual(["Build", "Tests", "Mutation"])
})
