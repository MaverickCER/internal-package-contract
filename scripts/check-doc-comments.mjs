// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `DocComments` check (see checks/doc-comments.ts). Prints one JSON envelope. The state is
// `absent` when the package has no package.json or does not export `./documentation.json`, `problem` when its
// package.json is not JSON, `current` when every export's doc comment meets
// the rules in scripts/documentation/check.mjs, and `problem` with the gaps otherwise. The policy decides the verdict.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { getDocCommentProblems } from "./documentation/check.mjs"
import { getManifestTarget } from "./documentation/manifest.mjs"

const CWD = process.cwd()
const MANIFEST = path.join(CWD, "package.json")
let pkg
let unreadable = false
try {
  pkg = JSON.parse(readFileSync(MANIFEST).toString())
} catch {
  // No package.json exports nothing; one that is not JSON hides whether it exports the manifest, so it is a problem.
  unreadable = existsSync(MANIFEST)
}
if (unreadable) {
  process.stdout.write(
    JSON.stringify({
      ok: true,
      state: "problem",
      problems: [
        "package.json is not JSON, so its exports cannot be read. Fix it and run the contract again.",
      ],
    }),
  )
} else if (getManifestTarget(pkg) === undefined) {
  process.stdout.write(JSON.stringify({ ok: true, state: "absent" }))
} else {
  const problems = getDocCommentProblems(CWD, pkg)
  process.stdout.write(
    JSON.stringify(
      problems.length === 0
        ? { ok: true, state: "current" }
        : { ok: true, state: "problem", problems },
    ),
  )
}
