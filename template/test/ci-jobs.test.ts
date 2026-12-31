import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { auditCiJobs, auditNodeLines, readCiJobsOptions } from "./_ipc/ci-jobs.js"

// Every job of ci.yml that the ruleset does not require by name is waited for by the `required` job, so a job
// added to the workflow cannot be advisory by omission. A job that is not a gate is named in package.json under
// `"internal-package-contract": { "ciJobs": { "exempt": [...] } }`, which is a reviewed decision, not a default.
it("every gate job in ci.yml blocks a merge through the required job", () => {
  const manifest: unknown = JSON.parse(readFileSync("package.json", "utf8"))
  expect(
    auditCiJobs(readFileSync(".github/workflows/ci.yml", "utf8"), readCiJobsOptions(manifest)),
  ).toEqual([])
})

// The Node.js lines a merge must pass on come from the release schedule this package's standard records: every
// line in Active LTS or Maintenance from `engines.node` up, in a gate job, and the Current line, if there is one,
// in the advisory job. `"ciJobs": { "nodeLines": false }` turns this off for a package that does not run on Node.js.
it("ci.yml tests every Node.js line the release schedule supports", () => {
  const manifest: unknown = JSON.parse(readFileSync("package.json", "utf8"))
  expect(
    auditNodeLines({
      workflow: readFileSync(".github/workflows/ci.yml", "utf8"),
      manifest,
      options: readCiJobsOptions(manifest),
    }),
  ).toEqual([])
})
