// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Writes a whole file or none of it. The text goes to a temporary file beside the target, named for this process
// and a random id so two runs never share one, and is then renamed over the target. A rename within one folder is
// atomic, so a reader, a second run or a crash never sees a half-written file. A file that existed keeps its mode.
//
// The mode is given twice: when the file is made, so its contents are never open to more people than asked, and again
// once it is written, since the process umask takes bits away from the first.
//
// Windows refuses to replace a file for as long as another process has it open: a second run, a virus scanner, an
// editor. That passes in moments, so there the rename is tried again for about five seconds.

import { randomUUID } from "node:crypto"
import { chmodSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { chmod, rename, rm, stat, writeFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"

/** The codes Windows gives when the file to replace is open somewhere. */
const OPEN_ELSEWHERE_CODES = new Set(["EACCES", "EBUSY", "EPERM"])
/** How long to wait before each new try, in milliseconds. */
const RENAME_WAITS_MS = [10, 20, 50, 100, 200, 400, 800, 1000, 1000, 1500]

/**
 * @param {unknown} error - what a rename threw.
 * @returns {void} when Windows may allow the same rename in a moment.
 * @throws {unknown} `error` itself when it will not change by waiting.
 */
function assertOpenElsewhere(error) {
  const code = /** @type {NodeJS.ErrnoException} */ (error).code
  if (process.platform !== "win32" || !OPEN_ELSEWHERE_CODES.has(String(code))) throw error
}

/**
 * Renames `from` over `to`, waiting on Windows while another process has `to` open.
 * @param {string} from - the finished temporary file.
 * @param {string} to - the file to replace.
 * @returns {void}
 * @throws {Error} the rename's own error.
 */
export function renameIntoPlace(from, to) {
  for (const wait of RENAME_WAITS_MS) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      assertOpenElsewhere(error)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    }
  }
  renameSync(from, to)
}

/**
 * The same as {@link renameIntoPlace}, without blocking.
 * @param {string} from - the finished temporary file.
 * @param {string} to - the file to replace.
 * @returns {Promise<void>}
 * @throws {Error} the rename's own error.
 */
async function renameIntoPlaceAsync(from, to) {
  for (const wait of RENAME_WAITS_MS) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      assertOpenElsewhere(error)
      await sleep(wait)
    }
  }
  await rename(from, to)
}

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
    renameIntoPlace(temporary, file)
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
    await renameIntoPlaceAsync(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}
