// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The executable's last-resort handler. An error that no command caught, thrown or rejected, reaches it. It prints
// the error with what to do next and ends the run with exit code 1 straight away: the run stops failed, so no later
// step can set a passing exit code after an error left it in an unknown state.
import { writeSync } from "node:fs"

import { getRedactorFor } from "./redact.mjs"

/** Where an error the executable did not expect is reported. */
export const ISSUES_URL = "https://github.com/MaverickCER/internal-package-contract/issues"

/**
 * @param {unknown} error - what was thrown or rejected.
 * @returns {string} the error, with its stack when it has one, and what to do next.
 */
export function getLastResortMessage(error) {
  const detail =
    error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error)
  return `The internal-package-contract command stopped on an error no command handled:\n${detail}\nRun the same command again. If it stops the same way, report it at ${ISSUES_URL} with the output above.\n`
}

/**
 * Installs the handler for uncaught exceptions and unhandled rejections.
 * @param {{ on: (event: string, listener: (error: unknown) => void) => unknown, exit: (code: number) => void, env?: Record<string, string | undefined> }} proc -
 *   the process to watch; `process` in the executable. Each secret value in its `env` is redacted from the message
 *   (scripts/redact.mjs).
 * @param {(text: string) => void} [write] - how the message is written; to standard error, synchronously, by default,
 *   so it is out before the process exits.
 * @returns {(error: unknown) => void} the handler.
 */
export function installLastResort(proc, write = (text) => writeSync(2, text)) {
  const redacted = getRedactorFor(proc.env ?? {})
  const handle = (/** @type {unknown} */ error) => {
    write(redacted(getLastResortMessage(error)))
    proc.exit(1)
  }
  proc.on("uncaughtException", handle)
  proc.on("unhandledRejection", handle)
  return handle
}
