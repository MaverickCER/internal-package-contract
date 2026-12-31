// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What a published benchmark page or warning shows of a failure's message: its first line, with every
// absolute path cut to its file name. The stack trace and the paths of the machine that ran the benchmark
// stay in results.json.

/**
 * Where a path inside a message can start. One place is after whitespace, a quote, a parenthesis or
 * `=` (`path=/tmp/x.json`). The other is after a `:` that follows a word of two or more characters
 * and comes directly before a single `/` (`key:/tmp/x.json`). Never inside a URL (`https://`) or
 * after a drive letter (`D:/`).
 */
const DELIMITER = /([\s'"`()=]|(?<=[^\s'"`()=]{2}):(?=\/(?!\/)))/

/**
 * @param {string} token - one word of a message.
 * @returns {string} the token, or `…/<file name>` when it is an absolute path with at least one folder.
 */
function redact(token) {
  const absolute = token.startsWith("/") || /^[A-Za-z]:[\\/]/.test(token)
  const segments = token.split(/[\\/]/)
  return absolute && segments.length > 2 ? `…/${segments[segments.length - 1]}` : token
}

/**
 * @param {string} message - an error message, possibly with a stack trace.
 * @returns {string} its first line, with absolute paths reduced to their file name.
 */
export function getPublicMessage(message) {
  return message.split("\n")[0].split(DELIMITER).map(redact).join("")
}
