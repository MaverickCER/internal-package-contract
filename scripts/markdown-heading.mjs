// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// One rule both Markdown heading readers share (DocsFragments and ReadmeStructure): the text of an ATX heading
// without its closing `#`s. Cut in code rather than by a regular expression, so a long line is read in linear time.

/**
 * @param {string} text - an ATX heading's text after its opening `#`s and space.
 * @param {(character: string) => boolean} isBlank - whether a character counts as space around the closing `#`s.
 * @returns {string} the text without its trailing space, closing `#`s and the space before them. The first character
 *   always stays, so a heading is never emptied.
 */
export function getWithoutClosingHashes(text, isBlank) {
  let end = text.length
  while (end > 1 && isBlank(text.charAt(end - 1))) end -= 1
  while (end > 1 && text.charAt(end - 1) === "#") end -= 1
  while (end > 1 && isBlank(text.charAt(end - 1))) end -= 1
  return text.slice(0, end)
}

/** @param {string} character @returns {boolean} whether it is a space or a tab, as an ATX heading's spacing. */
export const getIsSpaceOrTab = (character) => character === " " || character === "\t"

/** @param {string} character @returns {boolean} whether it is white space, as `\s` matches it. */
export const getIsWhiteSpace = (character) => /^\s$/u.test(character)
