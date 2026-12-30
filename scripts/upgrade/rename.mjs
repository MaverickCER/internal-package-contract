// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Moves a package from the unscoped name this package was installed under before 0.22.0
// (`internal-package-contract`) to the scoped one (`@maverickcer/internal-package-contract`).
//
// It rewrites the dependency entry in package.json and the places a package names the standard by
// its npm name, in the files git tracks:
//   - import specifiers: `from "internal-package-contract/eslint"`, `import("internal-package-contract")`,
//     `require("internal-package-contract/config/typedoc")`, and the same inside JSON such as
//     `"extends": "internal-package-contract/tsconfig"`;
//   - paths into the install: `node_modules/internal-package-contract/...`;
//   - `dependency-name: internal-package-contract` in `.github/dependabot.yml` and the pin-sync workflow.
//
// It never touches the settings key `"internal-package-contract": { ... }` in package.json or the
// `internal-package-contract` command: both keep the unscoped name.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { QUERY_LIMIT_MS } from "../command-limits.mjs"
import { PACKAGE_NAME } from "../package-name.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

/** The files that can name the standard by its npm name. */
const TEXT_FILE = /\.(?:[cm]?[jt]sx?|json|jsonc|ya?ml|md)$/u

/**
 * A quoted specifier of a subpath: `"internal-package-contract/eslint"`. A path into the repository's `.github/` (a
 * workflow file) names a file in the GitHub repository, not an import, so it keeps the repository's name.
 */
const SUBPATH = /(?<=["'`])internal-package-contract\/(?!\.github\/)(?=[\w.*-])/gu

/** A bare specifier in an import, a dynamic import or a require: `from "internal-package-contract"`. */
const BARE =
  /((?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`])internal-package-contract(?=["'`])/gu

/**
 * A Dependabot or pin-sync `dependency-name:` that names the standard: Dependabot ignores the standard, and pin sync
 * moves it, both by its npm name.
 */
const DEPENDENCY_NAME =
  /^([ \t]*(?:-[ \t]*)?dependency-name:[ \t]*)["']?internal-package-contract["']?([ \t]*(?:#.*)?)$/gmu

/** A path into the install, which a script or a workflow runs files from. */
const INSTALLED = /node_modules\/internal-package-contract(?=\/|\b)/gu

/**
 * @param {string} text - a file's text.
 * @returns {string} the text with each npm-name reference to the standard moved to the scoped name.
 */
export function renameReferences(text) {
  return text
    .replace(SUBPATH, `${PACKAGE_NAME}/`)
    .replace(BARE, `$1${PACKAGE_NAME}`)
    .replace(INSTALLED, `node_modules/${PACKAGE_NAME}`)
    .replace(DEPENDENCY_NAME, `$1"${PACKAGE_NAME}"$2`)
}

/** A dependency entry: the old name as a key whose value is a version or source string. */
const DEPENDENCY_KEY = /"internal-package-contract"(?=\s*:\s*")/gu

/**
 * @param {string} text - package.json text.
 * @returns {string} the text with the dependency entry renamed in place (so the formatting and key order stay),
 *   and every other reference renamed as in {@link renameReferences}. The settings key, whose value is an
 *   object, and the `contract` script's command, a value, keep the unscoped name.
 */
export function renameManifest(text) {
  return renameReferences(text.replace(DEPENDENCY_KEY, JSON.stringify(PACKAGE_NAME)))
}

/**
 * @param {string} cwd - the package root.
 * @returns {string[] | undefined} the files git tracks, then the empty text after git's last separator, or undefined
 *   when git could not list them.
 */
function getTrackedFiles(cwd) {
  const listed = spawnSync("git", ["ls-files", "-z"], {
    cwd,
    encoding: "utf8",
    timeout: QUERY_LIMIT_MS,
  })
  if (listed.status !== 0) return undefined
  return listed.stdout.split("\0")
}

/**
 * Renames the dependency and its references in the package at `cwd`.
 * @param {string} cwd - the package root.
 * @returns {{ changed: string[] } | { error: string }} the files rewritten, root-relative, or why it could not run.
 */
export function renameLegacyPackage(cwd) {
  const files = getTrackedFiles(cwd)
  if (files === undefined) {
    return {
      error:
        "git could not list the files here, so the references to the old name cannot be found. Run `git status` in this folder, fix what it reports, then run upgrade again.",
    }
  }
  const changed = []
  for (const file of files) {
    // No empty name is a text file. npm rewrites the lockfile on the install that follows; a changelog records what was.
    if (
      !TEXT_FILE.test(file) ||
      ["CHANGELOG.md", "package-lock.json"].includes(path.basename(file))
    )
      continue
    if (file.split("/").includes("node_modules")) continue
    const at = path.join(cwd, file)
    if (!existsSync(at)) continue
    const text = readFileSync(at, "utf8")
    const next = file === "package.json" ? renameManifest(text) : renameReferences(text)
    if (next === text) continue
    writeFileAtomic(at, next)
    changed.push(file)
  }
  return { changed }
}
