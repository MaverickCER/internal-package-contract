#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Runs actionlint for the GithubActions check: the verified, pinned binary (scripts/actionlint/fetch.mjs), or the
// one ACTIONLINT_BIN names. Its arguments go to actionlint unchanged, and its exit code is actionlint's. When the
// binary cannot be had, it prints one line, "actionlint was not run (<code>): <what to do>", and exits 3.
//
// actionlint lints the shell in `run:` steps only when it finds shellcheck, and skips that lint without a word
// otherwise. So this script finds shellcheck (scripts/actionlint/shellcheck.mjs) and puts `-shellcheck=<path>` ahead
// of the arguments; with none, it stops the same way, code `no-shellcheck`. The opt-out, `"skip"` in package.json's
// "internal-package-contract"."githubActions"."shellcheck", runs actionlint with `-shellcheck=` (shell lint off) and
// prints "shell lint skipped by opt-out", which the check records. A shellcheck flag in the arguments is left alone.
//
// The check starts this script with `inheritEnv: false` and an environment it builds from the one the consumer
// passes (checks/github-actions.ts), so the variables read here are the ones that check chose to hand on:
// IPC_ACTIONLINT_CACHE, the cache folder; ACTIONLINT_BIN, a binary to run instead. A proxy reaches Node's fetch
// through NODE_USE_ENV_PROXY and HTTPS_PROXY, HTTP_PROXY and NO_PROXY, set by that check alone.
//
// Public entry point: `@maverickcer/internal-package-contract/actionlint`, for linting workflows the GithubActions
// check does not read. Run the file (`node <resolved path> <args>`) or call main(env, args), passing the environment
// in. The contract either way: the arguments go to actionlint unchanged, after the `-shellcheck=` flag described
// above; the exit code is actionlint's, or 3 with the one line when it was not run; before every run the binary's
// SHA-256 is checked against the pinned table (scripts/actionlint/assets.mjs), and a download's archive is checked
// before it is unpacked; the cache is the folder IPC_ACTIONLINT_CACHE names, or DEFAULT_CACHE resolved against the
// working directory. ACTIONLINT_BIN skips the SHA-256 check and the download and runs the binary it names as it is:
// it is meant for tests and for machines with no network, where you have verified the binary yourself. Importing the
// module runs nothing.

import { spawnSync } from "node:child_process"
import path from "node:path"
import { ActionlintError, ensureActionlint } from "./fetch.mjs"
import { SHELLCHECK_SETTING, readShellcheckSetting, resolveShellcheck } from "./shellcheck.mjs"
import { getIsEntryPoint } from "../entry-point.mjs"

/** The cache folder when the check names none, under the consumer's own node_modules. */
export const DEFAULT_CACHE = path.join(
  "node_modules",
  ".cache",
  "internal-package-contract",
  "actionlint",
)

/**
 * @param {Record<string, string | undefined>} env - the environment the check built.
 * @param {string[]} args - actionlint's arguments.
 * @param {object} [seams] - test seams; the real platform, network and process otherwise.
 * @param {typeof fetch} [seams.fetch]
 * @param {Readonly<Record<string, import("./assets.mjs").ActionlintAsset>>} [seams.assets]
 * @param {string} [seams.platform]
 * @param {string} [seams.arch]
 * @param {typeof spawnSync} [seams.spawn]
 * @param {string} [seams.cwd] - the package root, whose package.json holds the shellcheck setting.
 * @param {string} [seams.searchPlatform] - the platform whose PATH rules find shellcheck.
 * @returns {Promise<number>} the exit code.
 */
export async function runActionlint(env, args, seams = {}) {
  const spawn = seams.spawn ?? spawnSync
  let binary = env["ACTIONLINT_BIN"]
  if (!binary) {
    try {
      binary = await ensureActionlint({
        cacheDir: path.resolve(env["IPC_ACTIONLINT_CACHE"] || DEFAULT_CACHE),
        platform: seams.platform ?? process.platform,
        arch: seams.arch ?? process.arch,
        assets: seams.assets,
        fetch: seams.fetch,
      })
    } catch (error) {
      if (!(error instanceof ActionlintError)) throw error
      process.stderr.write(`actionlint was not run (${error.code}): ${error.message}\n`)
      return 3
    }
  }
  let lintArgs = args
  if (!args.some((arg) => /^--?shellcheck(?:=|$)/u.test(arg))) {
    const cwd = seams.cwd ?? process.cwd()
    const shellcheck = resolveShellcheck({
      setting: readShellcheckSetting(cwd),
      env,
      cwd,
      platform: seams.searchPlatform ?? process.platform,
    })
    if (!shellcheck.ok) {
      process.stderr.write(`actionlint was not run (${shellcheck.code}): ${shellcheck.message}\n`)
      return 3
    }
    if (shellcheck.skipped) {
      process.stderr.write(
        `actionlint ran without shell lint: shell lint skipped by opt-out (${SHELLCHECK_SETTING} is "skip"). Remove the setting to lint the shell in run: steps.\n`,
      )
    }
    lintArgs = [shellcheck.flag, ...args]
  }
  const result = spawn(binary, lintArgs, { stdio: "inherit", env })
  if (result.error !== undefined) {
    process.stderr.write(
      `actionlint was not run (spawn-failed): ${binary} could not start (${result.error.message}). Point ACTIONLINT_BIN at a working actionlint, or unset it to use the verified copy.\n`,
    )
    return 3
  }
  return result.status ?? 1
}

// Stryker disable all: the process entry point, exercised by the GithubActions check
if (getIsEntryPoint(import.meta.url)) {
  process.exitCode = await runActionlint(process.env, process.argv.slice(2))
}
// Stryker restore all
