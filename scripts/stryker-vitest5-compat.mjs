// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Makes `@stryker-mutator/vitest-runner` work with Vitest 5 when the installed runner is older than 10.1.1, the
// first release that carries the upstream fix. This package requires ^10.1.1; a consumer's own older runner is
// patched here.
//
// Vitest 5 matches `testNamePattern` against the suite chain and the test name joined by ` > `
// (https://vitest.dev/guide/migration/). The runner joins them with a single space, so on Vitest 5 the pattern
// matches nothing. Every mutant with per-test coverage runs zero tests and survives, and the `Mutation` check fails
// with a report in which nothing is killed. Tracked upstream as stryker-mutator/stryker-js#6210.
//
// The fix is one expression in the two runner files that build and record test names:
//
//   nameParts.join(' ').trim()   ->   nameParts.join(' > ').trim()
//
// run-mutation.mjs applies it before Stryker starts. It applies only when Vitest 5 or later and the
// runner are both installed and both files carry the old expression. It never applies twice. A
// runner whose files join names with a `separator` (`nameParts.join(separator)`) has the upstream fix and is left
// alone. A runner
// this script does not recognise is left alone and reported, so a run with zero kills has a named
// cause.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { renameIntoPlace } from "./write-file-atomic.mjs"

/** The expression the runner ships with. */
export const LEGACY_JOIN = "nameParts.join(' ').trim()"

/** The same expression with the separator Vitest 5 matches on. */
export const VITEST_5_JOIN = "nameParts.join(' > ').trim()"

/**
 * The expression the upstream fix (runner 10.1.1) writes in both runner files; its presence means the file needs no
 * help. The setup file also names `testNameSeparator`, but test-helpers.js does not, so that name cannot mark both.
 */
export const UPSTREAM_FIX_MARKER = "nameParts.join(separator).trim()"

/** The runner files, relative to the directory of its entry point, that build or record test names. */
export const RUNNER_FILES = ["test-helpers.js", "stryker-setup.js"]

/**
 * A temporary path beside `file`, on the same filesystem so renaming it into place is atomic.
 * @param {string} file - the file about to be rewritten.
 * @param {number} pid - the current process id, so concurrent runs do not share a temporary file.
 * @returns {string} the temporary path.
 */
export function getTempPathFor(file, pid) {
  return `${file}.${String(pid)}.tmp`
}

/**
 * Rewrites a file without ever leaving it half-written: the new text goes to a temporary file first and is
 * renamed over the target. So a crash mid-write cannot leave a truncated runner file that would no longer be
 * recognised (and so never fixed again) until someone reinstalled it.
 * @param {string} file - the file to rewrite.
 * @param {string} text - its new contents.
 * @param {{ write: (file: string, text: string) => void, rename: (from: string, to: string) => void }} ops - file
 *   operations; defaults to the real ones.
 * @returns {void}
 */
export function writeFileAtomically(
  file,
  text,
  ops = { write: (target, contents) => writeFileSync(target, contents), rename: renameIntoPlace },
) {
  const temp = getTempPathFor(file, process.pid)
  ops.write(temp, text)
  ops.rename(temp, file)
}

/**
 * @param {string} version - a semver string such as `5.0.3`.
 * @returns {number | undefined} its major number, or undefined when it does not start with one.
 */
export function getMajorOf(version) {
  const match = /^(\d+)\./.exec(version)
  return match === null ? undefined : Number(match[1])
}

/**
 * @param {string} text - the contents of one runner file.
 * @returns {"patched" | "needs-patch" | "upstream-fixed" | "unrecognised"} what state that file is in.
 */
export function classify(text) {
  if (text.includes(VITEST_5_JOIN)) return "patched"
  if (text.includes(LEGACY_JOIN)) return "needs-patch"
  if (text.includes(UPSTREAM_FIX_MARKER)) return "upstream-fixed"
  return "unrecognised"
}

/**
 * Every directory from `cwd` up to the filesystem root, nearest first.
 * Built as a finite list from the path's own segments, so walking it cannot run unbounded.
 * @param {string} cwd - where to start.
 * @returns {string[]} the directories.
 */
export function getAncestorsOf(cwd) {
  const absolute = path.resolve(cwd)
  const { root } = path.parse(absolute)
  const relative = path.relative(root, absolute)
  const segments = relative === "" ? [] : relative.split(path.sep)
  return Array.from({ length: segments.length + 1 }, (_, up) =>
    path.join(root, ...segments.slice(0, segments.length - up)),
  )
}

/**
 * Walks up from a directory the way Node resolves packages, and returns the first install of `name`.
 * Done by hand because the runner is ESM-only, so `require.resolve` cannot reach it.
 * @param {string} cwd - where to start.
 * @param {string} name - the package name, e.g. `vitest` or `@stryker-mutator/vitest-runner`.
 * @param {(file: string) => boolean} exists - whether a path exists.
 * @returns {string | undefined} the package's directory, or undefined when no ancestor has it.
 */
export function findPackageDir(cwd, name, exists) {
  return getAncestorsOf(cwd)
    .map((dir) => path.join(dir, "node_modules", name))
    .find((candidate) => exists(path.join(candidate, "package.json")))
}

/**
 * @typedef {object} CompatIo
 * @property {(file: string) => boolean} exists
 * @property {(file: string) => string} readFile
 * @property {(file: string, text: string) => void} writeFile
 */

/**
 * @typedef {object} CompatResult
 * @property {"not-needed" | "patched" | "already-patched" | "upstream-fixed" | "unrecognised"} status
 * @property {string | undefined} vitestVersion - the installed Vitest version, when there is one.
 * @property {string[]} patched - the runner files this call rewrote.
 */

/**
 * Brings the installed Stryker Vitest runner in line with Vitest 5 when it needs it.
 * @param {string} cwd - the project root whose `node_modules` hold Vitest and the runner.
 * @param {CompatIo} io - file access; defaults to the real file system.
 * @returns {CompatResult} what was found and what was done.
 */
export function ensureStrykerVitest5Compat(
  cwd,
  io = {
    exists: existsSync,
    readFile: (file) => readFileSync(file, "utf8"),
    writeFile: writeFileAtomically,
  },
) {
  const vitestDir = findPackageDir(cwd, "vitest", io.exists)
  const runnerDir = findPackageDir(cwd, "@stryker-mutator/vitest-runner", io.exists)
  if (vitestDir === undefined || runnerDir === undefined) {
    return { status: "not-needed", vitestVersion: undefined, patched: [] }
  }

  const vitestVersion = JSON.parse(io.readFile(path.join(vitestDir, "package.json"))).version
  const major = getMajorOf(vitestVersion)
  if (major === undefined || major < 5) return { status: "not-needed", vitestVersion, patched: [] }

  const files = RUNNER_FILES.map((name) => path.join(runnerDir, "dist", "src", name))
  const texts = files.map((file) => io.readFile(file))
  const states = texts.map(classify)

  if (states.every((state) => state === "upstream-fixed")) {
    return { status: "upstream-fixed", vitestVersion, patched: [] }
  }
  if (states.every((state) => state === "patched")) {
    return { status: "already-patched", vitestVersion, patched: [] }
  }
  // Rewrite only when every file is one we understand. Patching one of two would leave two things
  // out of step: the names the setup file records, and the pattern the runner builds from them.
  if (!states.every((state) => state === "patched" || state === "needs-patch")) {
    return { status: "unrecognised", vitestVersion, patched: [] }
  }

  const patched = []
  files.forEach((file, index) => {
    if (states[index] !== "needs-patch") return
    io.writeFile(file, texts[index].replace(LEGACY_JOIN, VITEST_5_JOIN))
    patched.push(file)
  })
  return { status: "patched", vitestVersion, patched }
}
