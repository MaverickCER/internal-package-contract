#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `npm run contract` for THIS repository: its own self-contract. It loads `repo-contract.config.ts` (not
// `contract.ts`, the product a consumer runs; that file's header says why) through tsx and runs it with the
// installed `repo-contract` engine. The run loop is `scripts/contract-run.mjs`, shared with `bin/contract.mjs`,
// so `--checks`, `--skip`, `--scope`, `--strict` and the rest behave the same here. The pre-commit and pre-push
// hooks reach this through `npm run`, because only npm puts node_modules/.bin on PATH for the plain command
// names the config spawns. Only `process.exitCode` is set; `process.exit()` is never called.

import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { runRepoContract } from "repo-contract"
import { runContract } from "./contract-run.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const CONFIG_URL = pathToFileURL(path.join(ROOT, "repo-contract.config.ts")).href
const { register } = await import("tsx/esm/api")
const UNREGISTER = register()
const { default: config } = await import(CONFIG_URL)
await UNREGISTER()

try {
  await runContract({
    runRepoContract,
    config,
    cwd: ROOT,
    title: "internal-package-contract self-check",
  })
} catch (error) {
  // A mistake in how the command was typed is told in one line, as bin/contract.mjs tells it; anything else keeps
  // its stack.
  if (!(error instanceof Error) || error.usage !== true) throw error
  process.stderr.write(`contract: ${error.message}\n`)
  process.exitCode = 1
}
