// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `EngineMatrix` check (see checks/engine-matrix.ts). Reads package.json and every
// `.github/workflows/*.yml` of the working directory, and prints one JSON envelope saying whether a workflow
// tests the minimum Node.js `engines.node` declares (scripts/engines/validate.mjs). A private package is
// `exempt` before anything is judged. The policy decides the verdict.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { judgeEngineMatrix } from "./engines/validate.mjs"

const CWD = process.cwd()
const MANIFEST_PATH = path.join(CWD, "package.json")
const MANIFEST = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH).toString()) : {}
const DIR = path.join(CWD, ".github", "workflows")
const WORKFLOWS = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((name) => /\.ya?ml$/.test(name))
      .map((name) => readFileSync(path.join(DIR, name)).toString())
  : []
const REPORT =
  MANIFEST.private === true ? { state: "exempt" } : judgeEngineMatrix(MANIFEST, WORKFLOWS)
process.stdout.write(JSON.stringify({ ok: true, ...REPORT }))
