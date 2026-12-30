// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract --explain <Check>`: what one check reads, when it fails, when it passes, what an
// exception can cover and where it runs, taken from the doc comment at the top of its file in `checks/`.
//
// The comment is the one source: the check's author already writes it, and `DocComments` keeps it honest, so
// nothing here restates it. The files are read as text, which keeps `--explain` fast and free of the contract's
// own tooling. A name no comment claims is refused with the closest names, because a typo is the usual cause.

import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { getRankedNames } from "./contract-help.mjs"

/** The paragraph openers that become named sections in `--json`, by the key they are given. */
const SECTIONS = [
  ["reads", /^Reads\b/],
  ["failsWhen", /^Fails\b/],
  ["passesWhen", /^Passes\b/],
  ["exceptions", /^Exceptions?\b/],
  ["runsIn", /^Runs in\b/],
  ["limit", /^Limit\b/],
  ["notRead", /^Not read\b/],
]

/**
 * @param {string} source - a check's file.
 * @returns {string | undefined} the text of its leading doc comment, without the comment markers.
 */
function getLeadingComment(source) {
  // Any `//` lines before it (the SPDX header) are skipped.
  const match = /^(?:\s*\/\/[^\n]*\n)*\s*\/\*\*([\s\S]*?)\*\//.exec(source)
  if (match === null) return undefined
  return match[1]
    .split("\n")
    .map((line) => line.replace(/^ \* ?/, "").trimEnd())
    .join("\n")
    .trim()
}

/** A blank line between two paragraphs of a comment, whose lines have no white space at their end. */
const BLANK_LINES = /\n{2,}/

/** @param {string} paragraph @returns {string} it on one line. */
const getOneLine = (paragraph) => paragraph.replace(/\n\s*/g, " ")

/**
 * @param {string} comment
 * @returns {{ named: string | undefined, listed: string[] }} the check the comment opens with, and every
 * capitalised name its first paragraph mentions (a file that holds several checks lists them).
 */
function getNamesIn(comment) {
  const [first] = comment.split(BLANK_LINES)
  const named = /^`([A-Z]\w*)`:/.exec(first)?.[1]
  const listed = [...first.matchAll(/`([A-Z]\w*)`/g)].map((match) => match[1])
  return { named, listed }
}

/**
 * @param {string} checksDir - the standard's `checks/` folder.
 * @returns {Map<string, { file: string, comment: string }>} every check name a doc comment claims, with its file.
 * A file's own opening name wins over a mention in another file's list.
 */
export function checkDocs(checksDir) {
  const docs = new Map()
  const mentioned = []
  // Stryker disable next-line MethodExpression: readdir order is platform-defined; sorting only makes the output stable, which a filesystem that already lists alphabetically cannot show.
  const entries = readdirSync(checksDir).sort()
  for (const entry of entries) {
    if (!entry.endsWith(".ts")) continue
    const comment = getLeadingComment(readFileSync(path.join(checksDir, entry)).toString())
    if (comment === undefined) continue
    const file = `checks/${entry}`
    const { named, listed } = getNamesIn(comment)
    if (named !== undefined) docs.set(named, { file, comment })
    else mentioned.push(...listed.map((name) => [name, { file, comment }]))
  }
  for (const [name, doc] of mentioned) if (!docs.has(name)) docs.set(name, doc)
  return docs
}

/**
 * @param {string} comment
 * @returns {Record<string, string>} the paragraphs that open with a known word, by section key.
 */
function getSectionsOf(comment) {
  const sections = Object.create(null)
  for (const paragraph of comment.split(BLANK_LINES)) {
    for (const [key, opener] of SECTIONS) {
      if (opener.test(paragraph) && sections[key] === undefined) {
        sections[key] = getOneLine(paragraph)
      }
    }
  }
  return sections
}

/**
 * @param {readonly string[]} argv - the arguments after the program name.
 * @returns {{ name: string | undefined, json: boolean }} the check asked for, and whether JSON was asked for.
 */
function parseArgs(argv) {
  const inline = argv.find((arg) => arg.startsWith("--explain="))
  const index = argv.indexOf("--explain")
  const value = inline === undefined ? argv[index + 1] : inline.slice("--explain=".length)
  const name = !value || value.startsWith("--") ? undefined : value
  return { name, json: argv.includes("--json") }
}

/**
 * @param {readonly string[]} argv
 * @param {string} packageRoot - where `checks/` is.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {number} 0 when the check is explained, 1 when the name is missing or unknown.
 */
export function run(argv, packageRoot, io) {
  const { name, json } = parseArgs(argv)
  const docs = checkDocs(path.join(packageRoot, "checks"))
  const names = [...docs.keys()].sort()
  const doc = docs.get(name)
  if (doc === undefined) {
    const close = getRankedNames(name ?? "", names, 3)
    const hint =
      name === undefined
        ? "--explain needs a check name. Run `internal-package-contract --explain <Check>` with one of these."
        : `"${name}" is not a check with a doc comment. Run \`internal-package-contract --explain <Check>\` with a closer name.`
    if (json)
      io.writeOut(
        `${JSON.stringify({ ok: false, error: hint, closest: close, checks: names }, null, 2)}\n`,
      )
    else io.writeError(`internal-package-contract: ${hint} Closest: ${close.join(", ")}.\n`)
    return 1
  }
  if (json) {
    const [summary] = doc.comment.split(BLANK_LINES)
    io.writeOut(
      `${JSON.stringify({ ok: true, check: name, file: doc.file, summary: getOneLine(summary), sections: getSectionsOf(doc.comment), comment: doc.comment }, null, 2)}\n`,
    )
    return 0
  }
  io.writeOut(`${name} (${doc.file})\n\n${doc.comment}\n`)
  return 0
}
