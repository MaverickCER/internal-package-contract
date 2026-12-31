// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * @param text - any text, hostile or not.
 * @param characters - the characters to drop, such as `"/"` or `". "`.
 * @returns `text` without the run of those characters at its end. It reads each character at most once; a pattern
 *   such as `/\/+$/` starts again at every slash, so a long run that is not at the end costs the square of its length.
 */
export function getWithoutTrailing(text: string, characters: string): string {
  let end = text.length
  while (end > 0 && characters.includes(text.charAt(end - 1))) end -= 1
  return text.slice(0, end)
}
