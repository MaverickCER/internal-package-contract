// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The length rule for the first sentence of each entry point a reader meets: the npm `description`, the README's bold
// lead, the site `description` and `hero.heading`. A reader decides in that sentence whether the package is for them,
// so it stays short enough to take in at once. Whether it states a benefit is a read, not a check.

/** The most words the first sentence of an entry point holds. */
export const MAX_FIRST_SENTENCE_WORDS = 25

/**
 * @param {string} text - prose, possibly with Markdown emphasis and code spans.
 * @returns {string} its first sentence: up to the first `.`, `!` or `?` that ends a word and is followed by a space
 *   and a capital letter, a digit or a quote, or by the end of the text. A dot inside a word (`e.g.`, `v1.2`) does
 *   not end it.
 */
export function getFirstSentenceOf(text) {
  const flat = text.replace(/\s+/gu, " ").trim()
  const end = /[.!?](?= ["'`([*]*[A-Z0-9])(?<![A-Za-z]\.[A-Za-z]\.)/u.exec(flat)
  return end === null ? flat : flat.slice(0, end.index + 1)
}

/**
 * @param {string} text - a sentence.
 * @returns {number} its words: whitespace-separated runs that hold a letter or a digit.
 */
export function getWordsIn(text) {
  return text.split(/\s/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
}

/**
 * @param {string} label - where the text lives, as a reader finds it ("package.json description").
 * @param {unknown} text - that text; anything but a string has no first sentence and no problem.
 * @returns {string[]} one problem when its first sentence is over {@link MAX_FIRST_SENTENCE_WORDS} words.
 */
export function getFirstSentenceProblems(label, text) {
  if (typeof text !== "string") return []
  const sentence = getFirstSentenceOf(text)
  const count = getWordsIn(sentence)
  return count > MAX_FIRST_SENTENCE_WORDS
    ? [
        `${label}: the first sentence is ${String(count)} words; keep it to ${String(MAX_FIRST_SENTENCE_WORDS)} or fewer. Cut it to what the reader gets, and move the detail to the next sentence.`,
      ]
    : []
}

/**
 * @param {string} markdown - a README.
 * @returns {string | undefined} the text of its bold lead: the first paragraph after the title and badges that starts
 *   with `**`, up to the closing `**`; undefined when it has none.
 */
export function getBoldLeadOf(markdown) {
  let fence = false
  const prose = markdown.split("\n").filter((line) => {
    if (/^\s{0,3}(?:`{3}|~{3})/u.test(line)) fence = !fence
    return !fence
  })
  // The first line that opens with `**`, and the lines after it up to a blank one.
  const paragraph = /^\*\*.*(?:\n[^\S\n]*\S.*)*/mu.exec(prose.join("\n"))
  if (paragraph === null) return undefined
  return /\*\*(.*?)\*\*/u.exec(paragraph[0].replaceAll("\n", " "))?.[1]
}
