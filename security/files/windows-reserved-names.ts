// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The Windows reserved device names, as Microsoft's "Naming Files, Paths, and Namespaces" page lists them.
 *
 * Provenance (URL, read date, hash, quoted words) is in
 * `security/corpora/windows-reserved-names.provenance.json`. The page lists `CON`, `PRN`, `AUX`, `NUL`,
 * `COM1` to `COM9`, `COM¹ COM² COM³`, `LPT1` to `LPT9` and `LPT¹ LPT² LPT³`. It does not list `COM0`,
 * `LPT0`, `CONIN$` or `CONOUT$`, so they are not here.
 */

import { getWithoutTrailing } from "../trailing.js"

/** The names the page lists, exactly as written there. */
export const WINDOWS_RESERVED_NAMES: readonly string[] = Object.freeze([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "COM\u00b9",
  "COM\u00b2",
  "COM\u00b3",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
  "LPT\u00b9",
  "LPT\u00b2",
  "LPT\u00b3",
])

const RESERVED_LOWER: ReadonlySet<string> = new Set(
  WINDOWS_RESERVED_NAMES.map((n) => n.toLowerCase()),
)

/**
 * @param name - one path component, such as `nul.txt` or `CON. `.
 * @returns whether Windows would treat it as a reserved device name: letter case ignored, trailing dots and
 *   spaces dropped, and anything from the first dot on read as an extension.
 * @example
 * ```ts
 * getIsWindowsReservedName("NUL.tar.gz") // true
 * getIsWindowsReservedName("console") // false
 * ```
 */
export function getIsWindowsReservedName(name: string): boolean {
  const trimmed = getWithoutTrailing(name, ". ")
  const dot = trimmed.indexOf(".")
  const stem = getWithoutTrailing(dot === -1 ? trimmed : trimmed.slice(0, dot), " ")
  return RESERVED_LOWER.has(stem.toLowerCase())
}
