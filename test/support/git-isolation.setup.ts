import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll } from "vitest"
import {
  GIT_ISOLATION_PREFIX,
  formatIsolatedGlobalConfig,
  listInheritedGlobalConfigs,
} from "./git-isolation.js"

// Runs before each test file (vitest setupFiles). `git init` runs the global reference-transaction hook while it
// creates HEAD, before any per-repository setting exists, so the isolation is global: every git process a test starts
// inherits GIT_CONFIG_GLOBAL, which keeps the machine's own settings and swaps in an empty hooks folder.
const folder = mkdtempSync(path.join(os.tmpdir(), GIT_ISOLATION_PREFIX))
const emptyHooks = path.join(folder, "hooks")
mkdirSync(emptyHooks)
const config = path.join(folder, "gitconfig")
writeFileSync(
  config,
  formatIsolatedGlobalConfig(listInheritedGlobalConfigs(process.env, os.homedir()), emptyHooks),
)
// Destructuring and Reflect keep the reads and writes plain under any lint and tsc index-signature settings.
const { GIT_CONFIG_GLOBAL: previous } = process.env
Reflect.set(process.env, "GIT_CONFIG_GLOBAL", config)

afterAll(() => {
  if (previous === undefined) Reflect.deleteProperty(process.env, "GIT_CONFIG_GLOBAL")
  else Reflect.set(process.env, "GIT_CONFIG_GLOBAL", previous)
  rmSync(folder, { recursive: true, force: true })
})
