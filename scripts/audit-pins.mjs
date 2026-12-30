// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the remote pin audit (see pin-audit.mjs). Reads package-lock.json and every
// `.github/workflows/*.yml` of the working directory and asks GitHub about each full-SHA pin through `gh`.
// Needs the network and a logged-in `gh`; a call that fails for any other reason than a 404 is "blocked",
// which is not a pass. Only the `status` and `sha` fields of each reply are read. A compare of a diverged
// commit can exceed the default output buffer, which would turn the very defect this looks for into
// "blocked".
//
//   node node_modules/@maverickcer/internal-package-contract/scripts/audit-pins.mjs
//
// Exit codes: 0 every pin is real, 1 a pin is not, 2 blocked.

import { execFile } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { promisify } from "node:util"
import { QUERY_LIMIT_MS } from "./command-limits.mjs"
import { run } from "./pin-audit.mjs"

const EXEC_FILE_ASYNC = promisify(execFile)

async function getGh(apiPath) {
  try {
    // Only `status` and `sha` are read. The compare response for a commit that is ahead or diverged
    // lists every commit and file, and can pass the default 1 MiB buffer. That would turn the very
    // defect this audit looks for into "blocked".
    const { stdout } = await EXEC_FILE_ASYNC(
      "gh",
      ["api", apiPath, "--jq", "{status: .status, sha: .sha}"],
      {
        maxBuffer: Infinity,
        // A call stopped at its limit throws like any failed call, so its pin is reported as blocked.
        timeout: QUERY_LIMIT_MS,
      },
    )
    return { ok: true, status: 200, json: JSON.parse(stdout) }
  } catch (error) {
    const message = String(error?.stderr ?? error?.message ?? "")
    const status = Number(/HTTP (\d{3})/.exec(message)?.[1] ?? 0)
    return { ok: false, status }
  }
}

const ROOT = process.cwd()
const LOCK_PATH = path.join(ROOT, "package-lock.json")
const WORKFLOW_DIR = path.join(ROOT, ".github", "workflows")
const WORKFLOWS = existsSync(WORKFLOW_DIR)
  ? readdirSync(WORKFLOW_DIR)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort()
      .map((name) => ({
        file: `.github/workflows/${name}`,
        text: readFileSync(path.join(WORKFLOW_DIR, name), "utf8"),
      }))
  : []

process.exitCode = await run({
  lockfile: existsSync(LOCK_PATH) ? readFileSync(LOCK_PATH, "utf8") : undefined,
  workflows: WORKFLOWS,
  gh: getGh,
  io: {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  },
})
