// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the sibling-range gate (scripts/sibling-ranges.mjs). Reads package.json of the working directory,
// asks the registry npm is configured for for the latest version of each MaverickCER package it names, and exits 1
// with one line per range that excludes it. The release workflow runs it before `npm publish`.

import { readFileSync } from "node:fs"
import path from "node:path"
import { sync as spawnSync } from "cross-spawn"
import { getSiblingNames, getSiblingRangeProblems } from "./sibling-ranges.mjs"

const PACKAGE_JSON = readFileSync(path.join(process.cwd(), "package.json"), "utf8")
/** @type {Record<string, string | undefined>} */
const LATEST = Object.create(null)
for (const name of getSiblingNames(PACKAGE_JSON)) {
  const result = spawnSync("npm", ["view", `${name}@latest`, "version"], { encoding: "utf8" })
  const version = result.status === 0 ? String(result.stdout).trim() : ""
  if (version !== "") LATEST[name] = version
  else
    process.stderr.write(
      `npm view ${name} exited ${String(result.status)}: ${String(result.stderr).trim()}\n`,
    )
}
const PROBLEMS = getSiblingRangeProblems(PACKAGE_JSON, LATEST)
for (const problem of PROBLEMS) process.stderr.write(`${problem}\n`)
if (PROBLEMS.length > 0) process.exitCode = 1
else
  process.stdout.write(
    `Every MaverickCER dependency range admits its latest version (${Object.keys(LATEST).length} read).\n`,
  )
