// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `ReadmeStructure` check (see checks/readme-structure.ts). Reads package.json
// and README.md of the working directory and prints one JSON envelope. A private package is
// `exempt`. A README that is missing or breaks the shared layout (scripts/readme/validate.mjs) is
// `problem`; else `current`. The policy decides the verdict.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { getFirstSentenceProblems } from "./first-sentence.mjs"
import { validateReadme } from "./readme/validate.mjs"

const CWD = process.cwd()
const MANIFEST_PATH = path.join(CWD, "package.json")
const MANIFEST = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) : {}
const README_PATH = path.join(CWD, "README.md")
let report
if (MANIFEST.private === true) {
  report = { ok: true, state: "exempt" }
} else if (!existsSync(README_PATH)) {
  report = { ok: true, state: "problem", message: "README.md is missing." }
} else {
  const problems = [
    ...getFirstSentenceProblems("package.json description", MANIFEST.description),
    ...validateReadme(readFileSync(README_PATH, "utf8")),
  ]
  report =
    problems.length === 0
      ? { ok: true, state: "current" }
      : { ok: true, state: "problem", message: problems.join("\n") }
}
process.stdout.write(JSON.stringify(report))
