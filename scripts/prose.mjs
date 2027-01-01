// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The scan behind the `Prose` check (checks/prose.ts): no em-dash and no ` -- ` dash substitute in
// the prose a package writes. Prose is Markdown outside code, comments in TypeScript and
// JavaScript, and full-line comments in YAML and shell files. Code, strings and code spans are
// never read as prose. A comment that is a tool directive (ESLint's `-- reason` syntax among them)
// is skipped whole.
//
// Not read: the CHANGELOG and decision records (history), third-party text (CODE_OF_CONDUCT.md),
// and anything under node_modules or a fixtures directory. Generated files are not read either: API
// reports, benchmark reports, and any file whose first lines mark it generated. A generated file's
// prose comes from its generator's strings, which this scan does not read either.

import { createRequire } from "node:module"

const REQUIRE = createRequire(import.meta.url)
/** @type {typeof import("typescript")} */
const TS = REQUIRE("typescript")

/** A dash substitute standing alone between spaces, or an em-dash. */
const DASH = /(?<=\s)--(?=\s|$)|—/

/** Words that tell a reader what the package used to do or does now: repo text states the current state only. */
const HISTORY = /\b(?:no longer|now|still|before this)\b/iu

/** Words that claim a legal or audit standing a library cannot hold. */
const LEGAL = /\b(?:certified|compliant|guarantees|verified by a third party)\b/iu

/** Marks that make a word a quoted mention rather than a claim. */
const QUOTE_MARKS = new Set(['"', "'", "`", "\u201C", "\u201D", "\u2018", "\u2019"])
/** A negation earlier in the same clause makes a legal word the honest form: "not certified". */
const NEGATION = /\b(?:not|no|never|nothing|without|nor)\b[^.;:]*$/iu

/** Comments that carry their own syntax for another tool. */
const DIRECTIVE =
  /eslint-(?:disable|enable)|^\/\*\s*(?:eslint|global)\s|oxlint-|Stryker (?:disable|restore)|@ts-(?:expect-error|ignore|nocheck)|(?:v8|c8|istanbul) ignore|prettier-ignore|biome-ignore|knip-ignore|markdownlint-|jscpd:|@vitest-environment/

/** secretlint's own comment, which opens with the directive. One that only names a directive is prose. */
const SECRETLINT_DIRECTIVE = /^\s*(?:\/\/|\/\*|#)\s*secretlint-(?:disable|enable)/
const EXCLUDED =
  /(^|\/)(node_modules|fixtures?|__snapshots__)\/|(^|\/)(decisions|adr)\/|^docs\/api-report\/|^docs\/api\/|(^|\/)CHANGELOG\.md$|(^|\/)CODE_OF_CONDUCT\.md$|(^|\/)BENCHMARKS\.md$|\.d\.[cm]?ts$/

/** A marker in a file's first lines that says a tool wrote it. */
const GENERATED = /GENERATED FILE|Machine-generated|@generated|do not edit by hand/i

/**
 * @param {string} text - a file's content.
 * @returns {boolean} whether its first ten lines mark it as generated.
 */
export function getIsGenerated(text) {
  return GENERATED.test(text.split("\n", 10).join("\n"))
}

/** Documents that state what changed or quote a third party's wording, where "no longer" and "now" belong. */
const HISTORY_EXCLUDED = /(^|\/)\.changeset\/|(^|\/)specs\/asvs[\w-]*\.md$/

/**
 * @param {string} file - repo-relative path.
 * @returns {boolean} whether the file is a document held to the current-state rule: Markdown, except the changesets
 *   (they say what a release changes) and the ASVS tables (the standard's own wording).
 */
export function getIsHistoryFile(file) {
  return file.endsWith(".md") && !HISTORY_EXCLUDED.test(file)
}

/**
 * @param {string} file - repo-relative path.
 * @returns {boolean} whether the file holds prose this check reads.
 */
export function getIsProseFile(file) {
  if (EXCLUDED.test(file)) return false
  return /\.(md|[cm]?[jt]sx?|ya?ml|sh)$/.test(file)
}

/**
 * Blanks code spans so a dash inside one is not prose. A span opens and closes with the same run of
 * backticks and may wrap across lines, as Markdown allows. Line breaks are kept so line numbers
 * hold.
 */
const getBlankSpans = (text) =>
  text.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, (m) => m.replace(/[^\n]/g, " "))

/**
 * Puts a space in place of each web address: the words in one are its owner's, not this document's. An address holds
 * balanced parentheses, and ends at a table cell's edge. Punctuation after it belongs to the sentence and is kept.
 */
const getBlankAddresses = (line) =>
  line.replace(/https?:\/\/(?:\([^\s()<>\]|]*\)|[^\s()<>\]|])+(?<![.,;:!?])/giu, " ")

/**
 * @param {string} text - a Markdown document.
 * @returns {number[]} 1-based lines with a dash in prose.
 */
function getMarkdownLines(text, hit) {
  let fence = ""
  let comment = false
  /** @returns whether a line is prose, tracking the fence or HTML comment it opens or closes. */
  const getIsProse = (line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence === "" && marker !== undefined) {
      fence = marker
      return false
    }
    if (fence !== "") {
      // CommonMark closes a fence only with a run of the opener's character, at least as long, and nothing after
      // it but spaces; any other fence-like line is the block's content.
      const close = /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (close !== undefined && close[0] === fence[0] && close.length >= fence.length) fence = ""
      return false
    }
    // An HTML comment (a generated-region marker, a lint directive) is not prose.
    if (comment) {
      if (line.includes("-->")) comment = false
      return false
    }
    if (line.includes("<!--")) {
      comment = !line.slice(line.indexOf("<!--")).includes("-->")
      return false
    }
    return !/^ {4}|^\t/.test(line)
  }
  // Lines that are not prose (fences, indented code, HTML comments) are emptied first, so a span is
  // matched across prose lines only.
  // Stryker disable next-line StringLiteral: any filler without a dash or a backtick reads the same as an empty line.
  const prose = text.split("\n").map((line) => (getIsProse(line) ? line : ""))
  const hits = []
  getBlankSpans(prose.join("\n"))
    .split("\n")
    .forEach((line, i) => {
      if (hit(line)) hits.push(i + 1)
    })
  return hits
}

/**
 * Every comment in a TypeScript or JavaScript source, found through the parsed syntax tree. So a
 * template literal or a regular expression never hides the comments after it. Each node is asked
 * for the comments leading up to its full start and for the ones trailing its end on the same line.
 * @param {string} file - the path, which picks TSX or JSX parsing.
 * @param {string} text - the source.
 * @returns {[number, number][]} the comments' start and end offsets, sorted, without repeats.
 * @internal Exported for direct unit coverage.
 */
export function getCommentRanges(file, text) {
  const kind = /\.[jt]sx$/.test(file)
    ? TS.ScriptKind.TSX
    : /\.[cm]?js$/.test(file)
      ? TS.ScriptKind.JS
      : TS.ScriptKind.TS
  // Stryker disable next-line BooleanLiteral: parent links change no comment range, since `getChildren` is given the source file.
  const source = TS.createSourceFile(file, text, TS.ScriptTarget.Latest, false, kind)
  const found = new Map()
  const add = (ranges) => {
    for (const range of ranges ?? []) found.set(range.pos, range.end)
  }
  // `getChildren` includes punctuation tokens and the end-of-file token. So a comment after a
  // comma, before a closing brace or at the end of the file still leads some token.
  const visit = (node) => {
    add(TS.getLeadingCommentRanges(text, node.getFullStart()))
    add(TS.getTrailingCommentRanges(text, node.getEnd()))
    for (const child of node.getChildren(source)) visit(child)
  }
  visit(source)
  return [...found].sort((a, b) => a[0] - b[0])
}

/**
 * @param {string} file - the path, which picks the parser.
 * @param {string} text - a TypeScript or JavaScript source.
 * @returns {number[]} 1-based lines of comments with a dash.
 */
function getCodeCommentLines(file, text, hit) {
  const hits = new Set()
  // Consecutive `//` lines are one comment for code spans: a span may wrap from one line to the next.
  // Stryker disable next-line ArrayDeclaration: a seeded string never joins a comment, since no `//` comment both starts the file and follows a newline, and it slices to an empty body.
  const blocks = []
  for (const [start, end] of getCommentRanges(file, text)) {
    // Left out on its own, so the comments above and below it are still read.
    if (SECRETLINT_DIRECTIVE.test(text.slice(start, end))) continue
    const last = blocks[blocks.length - 1]
    if (
      last !== undefined &&
      text.startsWith("//", last[0]) &&
      text.startsWith("//", start) &&
      /^[ \t]*\r?\n[ \t]*$/.test(text.slice(last[1], start))
    )
      last[1] = end
    else blocks.push([start, end])
  }
  for (const [start, end] of blocks) {
    const body = text.slice(start, end)
    if (DIRECTIVE.test(body)) continue
    const firstLine = text.slice(0, start).split("\n").length
    getBlankSpans(body)
      .split("\n")
      .forEach((line, offset) => {
        if (hit(line)) hits.add(firstLine + offset)
      })
  }
  // Blocks run in file order and lines within a block ascend, so the hits are already sorted.
  return [...hits]
}

/**
 * @param {string} text - a YAML or shell file.
 * @returns {number[]} 1-based lines of full-line comments with a dash.
 */
function hashCommentLines(text, hit) {
  const hits = []
  text.split("\n").forEach((line, i) => {
    if (SECRETLINT_DIRECTIVE.test(line)) return
    if (/^\s*#(?!!)/.test(line) && !DIRECTIVE.test(line) && hit(getBlankSpans(line))) {
      hits.push(i + 1)
    }
  })
  return hits
}

/**
 * @param {string} line - a line of prose with its code spans blanked.
 * @returns {boolean} whether it carries an em-dash or a ` -- ` dash substitute.
 */
const getDashHit = (line) => DASH.test(line)

/**
 * @param {string} line - a line of prose with its code spans blanked.
 * @returns {boolean} whether it uses a word that tells what the package used to do, or does now.
 */
const getHistoryHit = (line) => HISTORY.test(getBlankAddresses(line))

/**
 * @param {string} line - a line of prose with its code spans blanked.
 * @returns {boolean} whether it claims a legal or audit standing outside a negation or quotes.
 */
const getLegalHit = (line) => {
  const prose = getBlankAddresses(line)
  for (const match of prose.matchAll(new RegExp(LEGAL.source, "giu"))) {
    const before = prose.charAt(match.index - 1)
    const after = prose.charAt(match.index + match[0].length)
    if (QUOTE_MARKS.has(before) && QUOTE_MARKS.has(after)) continue
    if (NEGATION.test(prose.slice(0, match.index))) continue
    return true
  }
  return false
}

/**
 * @param {string} file - repo-relative path, which picks the reader.
 * @param {string} text - the file's content.
 * @param {(line: string) => boolean} hit - judges one line of prose.
 * @returns {number[]} 1-based lines of prose the judge accepts.
 */
function getProseLines(file, text, hit) {
  if (file.endsWith(".md")) return getMarkdownLines(text, hit)
  if (/\.(ya?ml|sh)$/.test(file)) return hashCommentLines(text, hit)
  return getCodeCommentLines(file, text, hit)
}

/**
 * @param {string} file - repo-relative path, which picks the reader.
 * @param {string} text - the file's content.
 * @returns {number[]} 1-based lines where prose carries an em-dash or a ` -- ` dash substitute.
 */
export function getProseDashLines(file, text) {
  return getProseLines(file, text, getDashHit)
}

/**
 * @param {string} file - repo-relative path, which picks the reader.
 * @param {string} text - the file's content.
 * @returns {number[]} 1-based lines where prose says "no longer", "now", "still" or "before this".
 */
export function getProseHistoryLines(file, text) {
  return getProseLines(file, text, getHistoryHit)
}

/**
 * @param {string} file - repo-relative path, which picks the reader.
 * @param {string} text - the file's content.
 * @returns {number[]} 1-based lines where prose says "certified", "compliant", "guarantees" or "verified by a third
 *   party" outside a negation or quotes.
 */
export function getProseLegalLines(file, text) {
  return getProseLines(file, text, getLegalHit)
}
