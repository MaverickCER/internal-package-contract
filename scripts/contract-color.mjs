// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Whether the console output uses colour, and how a label is painted.
//
// Colour only repeats what the words already say: every result is printed with its label (`PASS`, `FAIL`,
// `SKIPPED`), so a reader who cannot see the colour, or whose terminal drops it, loses nothing. `NO_COLOR`
// (https://no-color.org, any non-empty value) turns colour off and wins over everything else. `FORCE_COLOR`
// turns it on without a terminal, unless it is `0` or `false`. Without either, colour is on only for a terminal.

/** The paint of each kind of label, as ANSI select-graphic-rendition codes. */
const CODES = { pass: "32", fail: "31", skipped: "33", note: "36" }

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ isTTY?: boolean }} [stream] - where the output goes.
 * @returns {boolean} whether to paint labels.
 */
export function getColorEnabled(env, stream) {
  if (env["NO_COLOR"]) return false
  const forced = env["FORCE_COLOR"]
  if (forced !== undefined && forced !== "") return forced !== "0" && forced !== "false"
  return stream?.isTTY === true
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ isTTY?: boolean }} [stream]
 * @returns {(kind: "pass" | "fail" | "skipped" | "note", text: string) => string} paints `text`, or returns it unchanged when colour is off.
 */
export function getPainter(env, stream) {
  if (!getColorEnabled(env, stream)) return (_kind, text) => text
  return (kind, text) => `\u001B[${CODES[kind]}m${text}\u001B[0m`
}
