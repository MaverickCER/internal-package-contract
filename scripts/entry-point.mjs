// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Whether a module is the script node was started with. Node gives a module its real path (import.meta.url) but
// leaves process.argv[1] as typed, so through a symlinked node_modules, as a workspace or a linked install has it,
// the two differ as written. Comparing them as written made a script do nothing there and exit 0.

import { realpathSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/**
 * @param {string | undefined} file - a path.
 * @returns {string} its real path, or the absolute path as written when it cannot be resolved.
 * @throws {TypeError} when there is no path.
 */
const getReal = (file) => {
  try {
    return realpathSync(file)
  } catch {
    // Not there: compare the path as written.
    return path.resolve(file)
  }
}

/**
 * @param {string} moduleUrl - the module's `import.meta.url`.
 * @param {string | undefined} [started] - the script node was started with; `process.argv[1]` unless given.
 * @returns {boolean} whether they are the same file, compared by real path; false, never a throw, when either names no file.
 */
export function getIsEntryPoint(moduleUrl, started = process.argv[1]) {
  try {
    return getReal(fileURLToPath(moduleUrl)) === getReal(started)
  } catch {
    // A URL that names no file, or no started script: not this module, so the script runs nothing.
    return false
  }
}
