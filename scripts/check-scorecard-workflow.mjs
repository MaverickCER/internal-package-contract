// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `ScorecardWorkflow` check (see checks/scorecard-workflow.ts). Reads
// package.json and every `.github/workflows/*.yml` of the working directory and prints one JSON
// envelope. A private package is `exempt`. With no workflow that publishes a Scorecard result
// (scripts/scorecard/validate.mjs) the state is `problem`; else `current`. The policy decides the
// verdict.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { validateScorecardWorkflows } from "./scorecard/validate.mjs"

const CWD = process.cwd()
const MANIFEST_PATH = path.join(CWD, "package.json")
const MANIFEST = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) : {}
const DIR = path.join(CWD, ".github", "workflows")
let report
if (MANIFEST.private === true) {
  report = { ok: true, state: "exempt" }
} else {
  const workflows = existsSync(DIR)
    ? readdirSync(DIR)
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => ({ name, text: readFileSync(path.join(DIR, name), "utf8") }))
    : []
  const problems = validateScorecardWorkflows(workflows)
  report =
    problems.length === 0
      ? { ok: true, state: "current" }
      : { ok: true, state: "problem", message: problems.join("\n") }
}
process.stdout.write(JSON.stringify(report))
