// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Writes a whole file or none of it. The text goes to a temporary file beside the target, named for this process
// and a random id so two runs never share one, and is then renamed over the target. A rename within one folder is
// atomic, so a reader, a second run or a crash never sees a half-written file. A file that existed keeps its mode.
//
// The mode is given twice: when the file is made, so its contents are never open to more people than asked, and again
// once it is written, since the process umask takes bits away from the first.

import { randomUUID } from "node:crypto"
import { chmodSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { chmod, rename, rm, stat, writeFile } from "node:fs/promises"

/**
 * @param {string} file
 * @returns {string} a temporary path beside `file`, unique to this process and call.
 */
function getTemporaryPathFor(file) {
  return `${file}.${String(process.pid)}.${randomUUID()}.tmp`
}

/**
 * Writes `data` to `file` so that `file` always holds either its old contents or all of `data`.
 * @param {string} file - the file to write; its folder must exist.
 * @param {string | Uint8Array} data - the whole new contents.
 * @param {{ mode?: number }} [options] - `mode` for the file; by default an existing file keeps its own.
 * @returns {void}
 * @throws {Error} the write's or rename's own error, after removing the temporary file.
 */
export function writeFileAtomic(file, data, options = {}) {
  const temporary = getTemporaryPathFor(file)
  const mode = options.mode ?? statSync(file, { throwIfNoEntry: false })?.mode
  try {
    writeFileSync(temporary, data, { mode })
    if (mode !== undefined) chmodSync(temporary, mode)
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/**
 * The same as {@link writeFileAtomic}, without blocking.
 * @param {string} file - the file to write; its folder must exist.
 * @param {string | Uint8Array} data - the whole new contents.
 * @param {{ mode?: number }} [options] - `mode` for the file; by default an existing file keeps its own.
 * @returns {Promise<void>}
 * @throws {Error} the write's or rename's own error, after removing the temporary file.
 */
export async function writeFileAtomicAsync(file, data, options = {}) {
  const temporary = getTemporaryPathFor(file)
  const mode = options.mode ?? (await stat(file).catch(() => undefined))?.mode
  try {
    await writeFile(temporary, data, { mode })
    if (mode !== undefined) await chmod(temporary, mode)
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}
