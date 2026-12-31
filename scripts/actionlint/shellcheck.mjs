// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Which shellcheck actionlint lints the shell in `run:` steps with. actionlint looks for `shellcheck` on PATH and,
// with none, skips that lint without a word, so the GithubActions check finds it here and passes actionlint its path
// (`-shellcheck=<path>`). With none, the run script stops and names the fix. The one way to lint without it is the
// opt-out, `"skip"` in package.json's "internal-package-contract"."githubActions"."shellcheck"; any other text there
// is the path of the binary to use. Install commands: ShellCheck's README
// (https://github.com/koalaman/shellcheck#installing, read 2026-12-25).

import { accessSync, constants, readFileSync, statSync } from "node:fs"
import path from "node:path"

/** Where the setting lives, as messages name it. */
export const SHELLCHECK_SETTING =
  'package.json "internal-package-contract"."githubActions"."shellcheck"'

/** One install command per OS, from ShellCheck's own README. */
export const SHELLCHECK_INSTALL =
  "Install it: `brew install shellcheck` (macOS), `sudo apt install shellcheck` (Debian, Ubuntu), `dnf install ShellCheck` (Fedora), `winget install --id koalaman.shellcheck` (Windows)"

/**
 * @param {string} cwd - the package root.
 * @returns {unknown} the setting's value, or undefined when package.json or the key is missing.
 */
export function readShellcheckSetting(cwd) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
    return manifest["internal-package-contract"].githubActions.shellcheck
  } catch {
    // No package.json, or no such block in it: not set.
  }
  return undefined
}

/**
 * @param {string} file - a path.
 * @param {string} platform - the platform; on Windows any file counts as runnable.
 * @returns {boolean} whether `file` is a file this platform can run.
 */
function getIsProgram(file, platform) {
  let program = false
  try {
    if (platform !== "win32") accessSync(file, constants.X_OK)
    program = statSync(file).isFile()
  } catch {
    // Not there, or not runnable.
  }
  return program
}

/**
 * @param {{ setting: unknown, env: Record<string, string | undefined>, cwd: string, platform: string }} input -
 *   the setting's value, the environment the check handed on, the package root and the platform.
 * @returns {{ ok: true, flag: string, skipped: boolean } | { ok: false, code: string, message: string }} the
 *   flag to hand actionlint, or why there is none.
 */
export function resolveShellcheck({ setting, env, cwd, platform }) {
  if (setting === "skip") return { ok: true, flag: "-shellcheck=", skipped: true }
  if (setting !== undefined) {
    if (typeof setting !== "string" || setting === "") {
      return {
        ok: false,
        code: "shellcheck-setting",
        message: `${SHELLCHECK_SETTING} must be "skip" or the path of the shellcheck binary; it is ${JSON.stringify(setting)}. Fix it in package.json.`,
      }
    }
    const file = path.resolve(cwd, setting)
    if (!getIsProgram(file, platform)) {
      return {
        ok: false,
        code: "shellcheck-setting",
        message: `${SHELLCHECK_SETTING} is ${JSON.stringify(setting)}, and ${file} is not a program shellcheck can run from. Point it at the shellcheck binary. ${SHELLCHECK_INSTALL}.`,
      }
    }
    return { ok: true, flag: `-shellcheck=${file}`, skipped: false }
  }
  const windows = platform === "win32"
  const folders = (env["PATH"] ?? env["Path"])?.split(windows ? ";" : ":")
  const names = windows
    ? (env["PATHEXT"] || ".EXE")
        .split(";")
        .filter((ext) => ext !== "")
        .map((ext) => `shellcheck${ext}`)
    : ["shellcheck"]
  // An empty entry means the current folder to a shell. It is passed over: a repository must not supply the program.
  const file = folders
    ?.filter((folder) => folder !== "")
    .flatMap((folder) => names.map((name) => path.resolve(cwd, folder, name)))
    .find((candidate) => getIsProgram(candidate, platform))
  if (file !== undefined) return { ok: true, flag: `-shellcheck=${file}`, skipped: false }
  return {
    ok: false,
    code: "no-shellcheck",
    message: `actionlint lints the shell in run: steps with shellcheck, and none is on PATH. ${SHELLCHECK_INSTALL}. Or set ${SHELLCHECK_SETTING} to the path of the shellcheck binary.`,
  }
}
