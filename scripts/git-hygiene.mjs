// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Evidence gatherer for the `GitHygiene` check (see checks/git-hygiene.ts). Prints one JSON object and
// always exits 0; the policy decides the verdict.
//
// What is read, from the working directory: whether it is a git repository, and every tracked path.
// Then the tracked text files holding a merge-conflict marker (through `git grep`, which skips
// binary files). Also the imports of tracked source that resolve only to a file git does not track
// (scripts/git-hygiene/imports.mjs), and the text of .gitignore. Last, whether .gitattributes,
// .editorconfig and .nvmrc exist, and which of `private`, `files`, `license`, `repository`,
// `engines.node`, `type` and `packageManager` package.json carries.

import { sync as spawnSync } from "cross-spawn"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

import { SOURCE_FILE, getUntrackedImports } from "./git-hygiene/imports.mjs"

const CWD = process.cwd()

function getGit(args) {
  const r = spawnSync("git", args, { cwd: CWD, encoding: "utf8" })
  return { ok: r.status === 0 && !r.error, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

function readIfExists(rel) {
  try {
    return readFileSync(path.join(CWD, rel), "utf8")
  } catch {
    return undefined
  }
}

const IS_REPO = getGit(["rev-parse", "--is-inside-work-tree"]).ok
const TRACKED = IS_REPO
  ? getGit(["ls-files"])
      .stdout.split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
  : []

// Conflict markers in tracked files (text only: git grep skips binary).
const CONFLICT = getGit(["grep", "-lE", "^(<{7}|={7}|>{7})( |$)", "--", "."])
const CONFLICT_FILES = CONFLICT.ok
  ? CONFLICT.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
  : []

// Imports in tracked source that only resolve to a file git does not track (ignored, or never added).
const TRACKED_SET = new Set(TRACKED)
const SOURCES = Object.fromEntries(
  TRACKED.filter((file) => SOURCE_FILE.test(file) && !file.startsWith("node_modules/")).map(
    (file) => [file, readIfExists(file) ?? ""],
  ),
)
const UNTRACKED_TARGETS = getUntrackedImports({
  files: SOURCES,
  tracked: TRACKED_SET,
  existsOnDisk: (file) => {
    try {
      return statSync(path.join(CWD, file)).isFile()
    } catch {
      return false
    }
  },
})

const PKG = (() => {
  try {
    return JSON.parse(readIfExists("package.json") ?? "{}")
  } catch {
    return {}
  }
})()

process.stdout.write(
  `${JSON.stringify({
    isRepo: IS_REPO,
    gitignore: readIfExists(".gitignore"),
    gitattributesPresent: existsSync(path.join(CWD, ".gitattributes")),
    editorconfigPresent: existsSync(path.join(CWD, ".editorconfig")),
    nvmrcPresent: existsSync(path.join(CWD, ".nvmrc")),
    tracked: TRACKED,
    conflictFiles: CONFLICT_FILES,
    untrackedTargets: UNTRACKED_TARGETS,
    pkg: {
      private: PKG.private === true,
      hasFiles: Array.isArray(PKG.files) && PKG.files.length > 0,
      hasLicense: typeof PKG.license === "string" && PKG.license.length > 0,
      hasRepository: Boolean(PKG.repository),
      hasEnginesNode: Boolean(PKG.engines && PKG.engines.node),
      hasType: PKG.type === "module" || PKG.type === "commonjs",
      hasPackageManager: typeof PKG.packageManager === "string",
    },
  })}\n`,
)
