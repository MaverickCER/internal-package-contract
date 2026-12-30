// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `GitHooks` check (see checks/git-hooks.ts). Asks git whether the working
// directory is a repository and what `core.hooksPath` and `contract-queue.hooksPath` are. Resolves that path and the bundled hooks/
// directory to their real locations, and prints one JSON envelope with the state
// (scripts/git-hooks.mjs). Under CI the state is `ci` whatever git says. A relative
// `core.hooksPath` or `contract-queue.hooksPath` is resolved against the working directory, which is the
// repository root here. The envelope also carries `contract-queue.hooksPath` as written and the bundled hooks/
// path relative to the working directory, which a failing message names.
// The policy decides the verdict.

import { sync as spawnSync } from "cross-spawn"
import { realpathSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { getHooksStatus, getIsCi } from "./git-hooks.mjs"

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CWD = process.cwd()
const IN_REPO = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: CWD }).status === 0
const CONFIGURED = spawnSync("git", ["config", "--get", "core.hooksPath"], {
  cwd: CWD,
  encoding: "utf8",
})
const QUEUED = spawnSync("git", ["config", "--get", "contract-queue.hooksPath"], {
  cwd: CWD,
  encoding: "utf8",
})
const QUEUED_PATH = QUEUED.status === 0 ? QUEUED.stdout.trim() : ""
const BUNDLED = path.join(PACKAGE_ROOT, "hooks")
const STATE = getHooksStatus({
  ci: getIsCi(process.env),
  inRepo: IN_REPO,
  // A relative core.hooksPath is relative to the repository root, which is where git is run from here.
  configured: CONFIGURED.status === 0 ? path.resolve(CWD, CONFIGURED.stdout.trim()) : undefined,
  queued: QUEUED_PATH === "" ? undefined : path.resolve(CWD, QUEUED_PATH),
  bundled: BUNDLED,
  realpath: (p) => realpathSync(p),
})
process.stdout.write(
  JSON.stringify({
    ok: true,
    state: STATE,
    queuedPath: QUEUED_PATH,
    expected: path.relative(CWD, BUNDLED) || BUNDLED,
  }),
)
