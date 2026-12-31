#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry for `internal-package-contract update-baseline` (dispatched by bin/contract.mjs). It runs
// `scripts/api-contract/update-baseline.ts` against the working directory. That rewrites every ApiContract
// target's `.repo-contract/api-contract/<target>/baseline.*` and the SurfaceContract baseline in the same run.
// The files are left for a person, or the CI job on the Changesets "Version Packages" branch, to review and
// commit. Each target's outcome is printed; `refused` and `failed` go to stderr and set exit code 1. That file's
// header has the outcome matrix.

import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const { register } = await import("tsx/esm/api")
const UNREGISTER = register()
const { runUpdateBaseline } = await import(
  pathToFileURL(path.join(PACKAGE_ROOT, "scripts", "api-contract", "update-baseline.ts")).href
)
const OUTCOMES = await runUpdateBaseline(process.cwd())
await UNREGISTER()

let failed = false
for (const outcome of OUTCOMES) {
  const line = `[${outcome.target}] ${outcome.message}`
  if (outcome.status === "updated" || outcome.status === "current") {
    process.stdout.write(`${line}\n`)
  } else {
    failed = true
    process.stderr.write(`${line}\n`)
  }
}
process.exitCode = failed ? 1 : 0
