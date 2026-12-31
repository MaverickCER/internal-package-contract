// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract sync`: reports whether the files this package owns in a consumer still match
// it, and, only when asked, brings them back. Applying a standard is a separate act from checking it.
//
//   internal-package-contract sync                  report; exit 1 if any file is missing or has drifted
//   internal-package-contract sync --apply          also write the files that are missing
//   internal-package-contract sync --apply --update also replace files that have drifted (shown first)
//   internal-package-contract sync --add <name>     start carrying a managed copy of shared code, and write it
//
// Nothing here runs at install time, and nothing outside the managed list is touched. A drifted
// file is overwritten only under `--update`, so a deliberate customization survives. A workflow is
// written with this package's version and the commit package-lock.json resolved. Until `npm
// install` records that commit, a missing workflow is reported, not written. A wrong argument exits
// 2.

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { releaseCommit, tagCommit } from "../init-lib.mjs"
import {
  COMMAND,
  CONFIG_KEY,
  LEGACY_PACKAGE_NAME,
  PACKAGE_NAME,
  getStandardDependency,
} from "../package-name.mjs"
import { COPIES, getEnrolledCopies, inspectManaged, wrapWithRequired } from "./inspect.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

const USAGE = "Usage: internal-package-contract sync [--apply [--update]] [--add <copy>]\n"

/**
 * @param {string} wanted
 * @param {string} have
 * @returns {string} the changes from `have` to `wanted` as unified-diff hunks, or a plain note without git.
 */
export function getUnifiedDiff(wanted, have) {
  // Stryker disable next-line StringLiteral: equivalent -- the prefix only names the temporary directory.
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-sync-diff-"))
  try {
    writeFileSync(path.join(dir, "yours"), have)
    writeFileSync(path.join(dir, "standard"), wanted)
    const result = spawnSync(
      "git",
      ["diff", "--no-index", "--no-color", "--", "yours", "standard"],
      { cwd: dir, encoding: "utf8" },
    )
    const lines = result.stdout.split("\n")
    const start = lines.findIndex((line) => line.startsWith("@@"))
    return start === -1 ? "(the files differ)\n" : lines.slice(start).join("\n")
  } finally {
    rmSync(dir, { recursive: true })
  }
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv
 * @param {string} options.cwd - the consumer's root.
 * @param {string} options.packageRoot - this package's root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {readonly { name: string, requires?: readonly string[] }[]} [options.copies] - the managed copies on offer; a test seam, defaulting to the real ones.
 * @param {(version: string) => string | undefined} [options.findTagCommit] - finds the commit a release tag names, for an install
 *   from npm; a test seam, defaulting to asking GitHub.
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, packageRoot, io, copies = COPIES, findTagCommit = tagCommit }) {
  let apply = false
  let update = false
  let add
  const unknown = []
  const items = argv[Symbol.iterator]()
  for (const arg of items) {
    if (arg === "--apply") apply = true
    else if (arg === "--update") update = true
    else if (arg === "--add") add = items.next().value ?? ""
    else unknown.push(arg)
  }
  if (add !== undefined && !copies.some(({ name }) => name === add)) {
    io.writeError(
      `[sync] unknown managed copy: ${add || "(none given)"}. Available: ${copies.map(({ name }) => name).join(", ")}.\n${USAGE}`,
    )
    return 2
  }
  if (unknown.length > 0 || (update && !apply && add === undefined)) {
    io.writeError(
      unknown.length > 0
        ? `[sync] unknown argument: ${unknown[0]}\n${USAGE}`
        : `[sync] --update needs --apply.\n${USAGE}`,
    )
    return 2
  }
  if (!existsSync(path.join(cwd, "package.json"))) {
    io.writeError("[sync] there is no package.json here; run it from the package's root.\n")
    return 2
  }
  const consumerManifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  if (getStandardDependency(consumerManifest)?.legacy === true) {
    const release = `v${String(JSON.parse(readFileSync(path.join(packageRoot, "package.json")).toString()).version)}`
    const notice = `the dependency is named "${LEGACY_PACKAGE_NAME}"; from 0.22.0 the standard is installed as ${PACKAGE_NAME}, and the files sync writes import it by that name. Run \`${COMMAND} upgrade ${release}\`: it renames the dependency and its import specifiers, keeps the "${CONFIG_KEY}" settings key, and then syncs.`
    if (apply || add !== undefined) {
      io.writeError(`[sync] stopped: ${notice}\n`)
      return 1
    }
    io.writeOut(`[sync] ${notice}\n`)
  }
  if (add !== undefined) {
    // Starting to carry a copy is an explicit act: it is recorded, then the file is written.
    const file = path.join(cwd, "package.json")
    const manifest = JSON.parse(readFileSync(file).toString())
    const enrolled = [
      ...new Set([...getEnrolledCopies(cwd), ...wrapWithRequired(add, copies)]),
    ].sort()
    manifest[CONFIG_KEY] = {
      ...manifest[CONFIG_KEY],
      copies: enrolled,
    }
    const next = `${JSON.stringify(manifest, null, 2)}\n`
    // Enrolling a copy already enrolled changes nothing, so the file is left as it is, mtime included.
    if (next !== readFileSync(file).toString()) writeFileAtomic(file, next)
    io.writeOut(`enrolled ${wrapWithRequired(add, copies).join(", ")} in package.json\n`)
    apply = true
  }
  const version = JSON.parse(
    readFileSync(path.join(packageRoot, "package.json")).toString(),
  ).version
  const lockPath = path.join(cwd, "package-lock.json")
  const sha = releaseCommit(
    existsSync(lockPath) ? readFileSync(lockPath).toString() : undefined,
    findTagCommit,
  )
  const pins = { ipcRef: `v${version}`, ipcSha: sha ?? "" }

  let unresolved = 0
  for (const entry of inspectManaged({ cwd, packageRoot, pins })) {
    if (entry.state === "current") {
      io.writeOut(`current  ${entry.to}\n`)
      continue
    }
    const unpinned = entry.wanted.includes("@ # ")
    if (entry.state === "missing") {
      if (apply && !unpinned) {
        mkdirSync(path.dirname(path.join(cwd, entry.to)), { recursive: true })
        writeFileAtomic(path.join(cwd, entry.to), entry.wanted)
        io.writeOut(`written  ${entry.to}\n`)
        continue
      }
      io.writeOut(
        `missing  ${entry.to}${unpinned ? " (no commit of internal-package-contract to pin it to: run npm install, and for an install from npm check that git can reach github.com, then sync again)" : ""}\n`,
      )
      unresolved += 1
      continue
    }
    io.writeOut(`drifted  ${entry.to}\n${getUnifiedDiff(entry.wanted, entry.have)}`)
    if (apply && update) {
      writeFileAtomic(path.join(cwd, entry.to), entry.wanted)
      io.writeOut(`updated  ${entry.to}\n`)
    } else {
      unresolved += 1
    }
  }
  if (unresolved > 0) {
    io.writeOut(
      apply
        ? "Drifted files were left as they are; add --update to replace them with the standard's.\n"
        : "Run `internal-package-contract sync --apply` to write missing files, and add --update to replace drifted ones.\n",
    )
    return 1
  }
  return 0
}
