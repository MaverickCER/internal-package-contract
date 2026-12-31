// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// commit-msg hook body: run commitlint against the message file, using the
// consumer's commitlint config if present, else the bundled baseline.

import { sync as spawnSync } from "cross-spawn"
import { existsSync } from "node:fs"
import path from "node:path"

const HOOKS_DIR = import.meta.dirname
const PACKAGE_ROOT = path.resolve(HOOKS_DIR, "..")

for (let dir = HOOKS_DIR; ;) {
  const bin = path.join(dir, "node_modules", ".bin")
  if (existsSync(bin)) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`
  const parent = path.dirname(dir)
  if (parent === dir) break
  dir = parent
}

const MESSAGE_FILE = process.argv[2]
if (!MESSAGE_FILE) {
  process.stderr.write("commit-msg hook: no message file\n")
  process.exit(1)
}

const CONFIG_CANDIDATES = [
  "commitlint.config.js",
  "commitlint.config.mjs",
  "commitlint.config.cjs",
  "commitlint.config.ts",
  ".commitlintrc",
  ".commitlintrc.json",
  ".commitlintrc.js",
  ".commitlintrc.cjs",
  ".commitlintrc.yml",
]
const HAS_OWN = CONFIG_CANDIDATES.some((c) => existsSync(path.join(process.cwd(), c)))

const ARGS = ["--edit", MESSAGE_FILE]
if (!HAS_OWN) ARGS.push("--config", path.join(PACKAGE_ROOT, "config", "commitlint.config.mjs"))

const RESULT = spawnSync("commitlint", ARGS, { stdio: "inherit" })
process.exit(typeof RESULT.status === "number" ? RESULT.status : 1)
