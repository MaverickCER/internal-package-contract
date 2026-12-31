// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The package manager `init` writes scripts for, read from the lockfile the package already has.
//
// The template's scripts, its workflows (which install with `npm ci`) and the pin `init` reads from the
// lockfile are npm's. A package that uses another manager would get scripts that do not run there, so `init`
// refuses it, names the reason and the next step, and writes nothing. `SUPPORTED` is the one place to extend
// when another manager's scripts, workflows and pin reading exist.

import { existsSync } from "node:fs"
import path from "node:path"

/** Every lockfile `init` recognises, and the manager that writes it. */
export const LOCKFILES = [
  ["package-lock.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
]

/** The managers the template can write scripts for, with the command prefix their scripts use. */
export const SUPPORTED = { npm: { run: "npm run" } }

/**
 * @param {string} cwd
 * @returns {{ manager: string, lockfile: string | undefined }[]} one entry per distinct manager whose lockfile is here.
 */
export function getLockfilesIn(cwd) {
  const found = []
  for (const [lockfile, manager] of LOCKFILES) {
    if (existsSync(path.join(cwd, lockfile)) && !found.some((item) => item.manager === manager)) {
      found.push({ manager, lockfile })
    }
  }
  return found
}

/**
 * @param {string} cwd
 * @returns {{ ok: true, manager: string, lockfile: string | undefined } | { ok: false, message: string }}
 * npm when there is no lockfile yet, else the manager that wrote it; a refusal for a manager the template cannot write scripts for, or for two.
 */
export function detectPackageManager(cwd) {
  const found = getLockfilesIn(cwd)
  if (found.length === 0) return { ok: true, manager: "npm", lockfile: undefined }
  if (found.length > 1) {
    const names = found.map((item) => item.lockfile).join(" and ")
    return {
      ok: false,
      message: `${names} both exist, so init cannot tell which package manager this package uses. Remove the lockfile of the manager you do not use, then run init again.`,
    }
  }
  const [only] = found
  if (only.manager in SUPPORTED) return { ok: true, ...only }
  return {
    ok: false,
    message: `this package uses ${only.manager} (${only.lockfile}). The template's scripts, workflows and pin reading are npm's, so init would write scripts that do not run here, and it has written nothing. Switch the package to npm (remove ${only.lockfile}, run \`npm install\`), then run init again. See the README section "Adopt it".`,
  }
}

/**
 * @param {string} manager - a key of {@link SUPPORTED}.
 * @param {string} script - a script of the template, written for npm.
 * @returns {string} the script with its `npm run` calls spelt for the manager.
 */
export function getScriptFor(manager, script) {
  return script.replaceAll("npm run", SUPPORTED[manager].run)
}
