// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The imports of a package's tracked source that resolve only to a file git does not track. Everything a
// local gate reads comes from the working tree. So a file hidden by a .gitignore pattern that is too wide,
// or never added, passes every check on the machine that has it. It is missing from every clean checkout,
// which is what CI and a consumer get. The `GitHygiene` check fails on each one found.
//
// Only relative specifiers are followed, with the extensions TypeScript and Node may resolve, and an
// `index` file in a directory. An import that resolves to nothing at all is left to the type check. A
// target under a folder a build, a test run or an install fills (GENERATED) is produced there, not
// missing, and is not reported.

import path from "node:path"
import { STRYKER_SANDBOX } from "../stryker-sandbox.mjs"

/** A file this reads for imports. */
export const SOURCE_FILE = /\.[cm]?[jt]sx?$/

/**
 * Folders a build, a test run or an install fills in, which are ignored on purpose. A file under
 * one is produced there, not source that a clean checkout is missing.
 */
export const GENERATED = ["node_modules/", "dist/", "coverage/", "reports/", ".benchmark-local/"]

/** A relative import, `export ... from`, dynamic `import()` or `require()`: group 1 is the specifier. */
const RELATIVE_IMPORT = /(?:\bfrom|\bimport(?:\s*\()?|\brequire\s*\()\s*["'](\.{1,2}\/[^"']*)["']/g

/** What a specifier may resolve to when its extension is left out or written as the compiled one. */
const EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".json",
  ".d.ts",
  ".d.mts",
  ".d.cts",
]

/**
 * @param {string} from - the importing file, relative to the root, with forward slashes.
 * @param {string} specifier - a relative specifier as written.
 * @returns {string[]} every file it can resolve to, relative to the root.
 */
export function getCandidates(from, specifier) {
  const base = path.posix.join(path.posix.dirname(from), specifier)
  const stem = base.replace(/\.[cm]?jsx?$/, "")
  return [
    base,
    ...EXTENSIONS.map((extension) => `${stem}${extension}`),
    ...EXTENSIONS.map((extension) => `${base}${extension}`),
    ...EXTENSIONS.map((extension) => `${base}/index${extension}`),
  ]
}

/**
 * @param {{
 *   files: Record<string, string>,
 *   tracked: ReadonlySet<string>,
 *   existsOnDisk: (file: string) => boolean,
 * }} input - the text of each tracked source file, what git tracks, and whether a file is on disk.
 * @returns {{ file: string, specifier: string, target: string }[]} each import whose only targets on disk are
 *   not tracked. An import that resolves to nothing at all is the type check's to report, not this.
 */
export function getUntrackedImports({ files, tracked, existsOnDisk }) {
  /** @type {{ file: string, specifier: string, target: string }[]} */
  const found = []
  for (const [file, text] of Object.entries(files)) {
    for (const match of text.matchAll(RELATIVE_IMPORT)) {
      const specifier = String(match[1])
      const options = getCandidates(file, specifier)
      if (options.some((option) => tracked.has(option))) continue
      const target = options.find(
        (option) =>
          existsOnDisk(option) &&
          !GENERATED.some((folder) => option.startsWith(folder)) &&
          !STRYKER_SANDBOX.test(option),
      )
      if (target !== undefined) found.push({ file, specifier, target })
    }
  }
  return found
}
