#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry for `internal-package-contract install-hooks` (dispatched by bin/contract.mjs). It gathers what
// `scripts/install-hooks.mjs` needs from git and the filesystem; the decision is made there. It exits 0 whether
// or not the hooks were installed.
import { sync as spawnSync } from "cross-spawn"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { run } from "../scripts/install-hooks.mjs"

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CWD = process.cwd()
process.exitCode = run({
  inRepo: spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: CWD }).status === 0,
  installed: existsSync(
    path.join(CWD, "node_modules", "@maverickcer", "internal-package-contract", "hooks"),
  ),
  packageHooks: path.join(PACKAGE_ROOT, "hooks"),
  prefix:
    spawnSync("git", ["rev-parse", "--show-prefix"], { cwd: CWD }).stdout?.toString().trim() ?? "",
  git: (args) => spawnSync("git", args, { cwd: CWD }).status ?? 1,
  write: (text) => process.stdout.write(text),
})
