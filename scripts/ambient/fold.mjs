// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Reads shipped text the way a runtime would, for the parts that need no program to run. A needle built
// from pieces ("process" + ".env", a template with a literal part, String.fromCharCode, a bracket access
// with a joined key, a computed property) is joined back into the literal text it would become, so the
// scan in scan.mjs finds it where it finds the plain spelling. Only literals are joined; a value that
// comes from a variable, a call or another file stays out of reach (see "Limit" in
// checks/ambient-capabilities.ts). Line breaks inside a joined expression are kept, so a hit lands on
// the line it was written on.

const DOUBLE = String.raw`"(?:[^"\\\n]|\\.)*"`
const SINGLE = String.raw`'(?:[^'\\\n]|\\.)*'`
const TEMPLATE = String.raw`\x60(?:[^\x60\\$\n]|\\.|\$(?!\{))*\x60`
const STR = `(?:${DOUBLE}|${SINGLE}|${TEMPLATE})`
const LIST = `${STR}(?:\\s*,\\s*${STR})*`
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const MAX_ROUNDS = 8

/**
 * @param {string} literal - a string literal as written, quotes included.
 * @returns {string} the text it holds.
 */
export function decode(literal) {
  return literal
    .slice(1, -1)
    .replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, esc) => {
      if (esc.length > 1)
        return String.fromCodePoint(Number.parseInt(esc.match(/[0-9a-fA-F]+/)[0], 16))
      return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" }[esc] ?? esc
    })
}

/**
 * @param {string} text
 * @returns {string[]} every string literal in `text`, as written.
 */
function getLiterals(text) {
  return Array.from(text.matchAll(new RegExp(STR, "g")), (match) => match[0])
}

/**
 * @param {string} matched - the text a rule replaced.
 * @param {string} value - what it becomes.
 * @returns {string} `value`, followed by the line breaks `matched` held.
 */
function keepLines(matched, value) {
  return value + "\n".repeat(matched.split("\n").length - 1)
}

const quote = (value) => JSON.stringify(value)

/** Each rule rewrites one way of building a literal from literals. */
const RULES = [
  [
    /String\s*\.\s*fromCharCode\s*\(\s*(\d+(?:\s*,\s*\d+)*)\s*(?:,\s*)?\)/g,
    (matched, codes) =>
      keepLines(matched, quote(String.fromCharCode(...codes.split(",").map(Number)))),
  ],
  [
    new RegExp(
      `\\[\\s*(${LIST})\\s*(?:,\\s*)?\\]\\s*\\.\\s*join\\s*\\(\\s*(?:(${STR})\\s*)?\\)`,
      "g",
    ),
    (matched, items, separator) =>
      keepLines(
        matched,
        quote(
          getLiterals(items)
            .map(decode)
            .join(separator === undefined ? "," : decode(separator)),
        ),
      ),
  ],
  [
    new RegExp(`(${STR})\\s*\\.\\s*concat\\s*\\(\\s*(${LIST})\\s*\\)`, "g"),
    (matched, head, rest) =>
      keepLines(matched, quote(decode(head) + getLiterals(rest).map(decode).join(""))),
  ],
  [
    new RegExp(`(${STR})\\s*\\+\\s*(${STR})`, "g"),
    (matched, left, right) => keepLines(matched, quote(decode(left) + decode(right))),
  ],
  [
    new RegExp(`\\$\\{\\s*(${STR})\\s*\\}`, "g"),
    (matched, literal) => keepLines(matched, decode(literal).replace(/[\x60\\$]/g, "\\$&")),
  ],
  [
    new RegExp(`(\\?\\.|[\\w$)\\]])\\s*\\[\\s*(${STR})\\s*\\]`, "g"),
    (matched, before, key) => {
      const name = decode(key)
      if (!IDENTIFIER.test(name)) return matched
      return keepLines(matched, `${before === "?." ? "?." : `${before}.`}${name}`)
    },
  ],
  [
    new RegExp(`([{,]\\s*)\\[\\s*(${STR})\\s*\\](\\s*[:(])`, "g"),
    (matched, before, key, after) => {
      const name = decode(key)
      return IDENTIFIER.test(name) ? keepLines(matched, `${before}${name}${after}`) : matched
    },
  ],
  [new RegExp(TEMPLATE, "g"), (matched) => quote(decode(matched))],
  [/\bprocess\s*(?:\?\.|\.)\s*env\b/g, (matched) => keepLines(matched, "process.env")],
]

/**
 * @param {string} text - a shipped file.
 * @returns {string} `text` with every literal built from literals written out, and every property
 *   reached by a literal key written as a dotted access. Text that builds nothing comes back unchanged.
 */
export function fold(text) {
  let current = text
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let next = current
    for (const [pattern, replace] of RULES) next = next.replace(pattern, replace)
    // Stryker disable next-line ConditionalExpression: equivalent. A round that changed nothing is repeated to the same
    // text, so stopping here only saves the time of the rounds left.
    if (next === current) break
    current = next
  }
  return current
}
