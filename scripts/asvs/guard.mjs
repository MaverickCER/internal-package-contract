// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The OWASP ASVS guard: reads a requirement map (`specs/asvs.json`) and answers what is wrong with it, as plain
 * sentences. Dependency-free ESM, the same guard repo-contract and the other MaverickCER packages run; it imports
 * nothing outside `node:`.
 *
 * Row schema (one row per ASVS requirement, ids `v5.0.0-<chapter>.<section>.<requirement>`):
 *
 * - `id`, `level` (1, 2 or 3), `chapter`, `text`: read from the OWASP source, never written by hand.
 * - `applicability`: `applies` (the package does it), `consumer` (the host application does it) or `not applicable`.
 * - `status`: `met`, `partial`, `planned`, `consumer` or `not applicable`.
 * - `evidence`: for `applies`, a list of `{ test, title }` (a test file and the exact title of an `it` or `test` in
 *   it) or `{ doc, heading }` (a Markdown file and a heading in it).
 * - `pointer`: for `consumer`, `file.md#Heading` naming the section that tells the application how.
 * - `reason`: for `not applicable`, why.
 * - `scope`: for `not applicable`, `host` (the package has no such flow, so the application meets it itself) or `none`
 *   (no application of this package has the thing).
 * - `answers`: for `scope: "host"`, the four statements that must all be true, each a sentence: `thing` (no package
 *   code generates, stores, checks, sends or configures it), `option` (no option, hook or default can satisfy or break
 *   it), `listener` (the package creates no listener for it and sets no TLS option) and `value` (the package hands the
 *   application no value the requirement is about).
 *
 * The map lists under `seams` the ids this package has a hook or a flow for; none of them may be a `host` row.
 * - `gap` and `next`: for `partial` and `planned`, what is missing and the next step.
 * - `note`: optional, one sentence of context shown beside the evidence.
 */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

export const STATUSES = ["met", "partial", "planned", "consumer", "not applicable"]
export const APPLICABILITIES = ["applies", "consumer", "not applicable"]
export const LEVELS = [1, 2, 3]
export const SCOPES = ["host", "none"]
/** The four statements a `host` row carries. */
export const ANSWERS = ["thing", "option", "listener", "value"]
/** The status values an `applies` row may hold. */
const APPLIES_STATUSES = ["met", "partial", "planned"]
/** The statuses a Level 1 row may hold while the public Level 1 line is shown. */
const LEVEL_1_STATUSES = ["met", "consumer", "not applicable"]
const ID = /^v\d+\.\d+\.\d+-\d+\.\d+\.\d+$/

/** Words a README or site must not use about the standard: they claim an outcome the package cannot give. */
export const CLAIM_WORDS = [
  "certified",
  "compliant with",
  "guarantees",
  "verified by a third party",
]

/** The slug a Markdown renderer gives a heading. */
export function getSlug(heading) {
  return heading
    .toLowerCase()
    .replaceAll(/[^a-z0-9 -]/g, "")
    .replaceAll(" ", "-")
}

/** The slugs of every heading in a Markdown text: a line of `#` marks, white space, then the heading. */
function getHeadingSlugs(text) {
  const slugs = new Set()
  for (const line of text.split("\n")) {
    const rest = line.replace(/^#+/, "")
    if (rest !== line && /^\s/.test(rest)) slugs.add(getSlug(rest.trim()))
  }
  return slugs
}

/**
 * Whether a test file holds an `it` or `test` with exactly this title: the quoted title, after `it(` or `test(`, or after
 * the `)(` that follows the table of `it.each(table)("title"`. White space may sit between the parenthesis and the quote.
 */
function getHoldsTitle(source, title) {
  return ['"', "'", "`"].some((quote) =>
    source
      .split(`${quote}${title}${quote}`)
      .slice(0, -1)
      .some((before) => /(?:\)|\b(?:it|test))\($/.test(before.trimEnd())),
  )
}

/** The problems with one evidence entry, as plain sentences. */
function getEvidenceProblems(entry, root) {
  if (entry === null || typeof entry !== "object") return ["an evidence entry is not an object"]
  if (typeof entry.test === "string") {
    const file = path.join(root, entry.test)
    if (!existsSync(file)) return [`test file ${entry.test} does not exist`]
    if (
      typeof entry.title !== "string" ||
      !getHoldsTitle(readFileSync(file, "utf8"), entry.title)
    ) {
      return [`${entry.test} holds no test titled ${JSON.stringify(entry.title)}`]
    }
    return []
  }
  if (typeof entry.doc === "string") {
    const file = path.join(root, entry.doc)
    if (!existsSync(file)) return [`document ${entry.doc} does not exist`]
    if (
      typeof entry.heading !== "string" ||
      !getHeadingSlugs(readFileSync(file, "utf8")).has(getSlug(entry.heading))
    ) {
      return [`${entry.doc} has no heading ${JSON.stringify(entry.heading)}`]
    }
    return []
  }
  return ["an evidence entry names neither a test nor a document"]
}

/** Whether `value` is text that says something. */
function getIsSentence(value) {
  return typeof value === "string" && value.trim() !== ""
}

/** The problems of the map's seam list: a host row on a seam, a seam that is no row, or no list beside host rows. */
function getSeamProblems(map) {
  const hosts = new Set(map.rows.filter((row) => row.scope === "host").map((row) => row.id))
  if (!Array.isArray(map.seams))
    return hosts.size === 0 ? [] : ["the map has host rows and lists no seams"]
  const ids = new Set(map.rows.map((row) => row.id))
  return map.seams.flatMap((id) => {
    if (!ids.has(id)) return [`${id}: listed as a seam but is no row of the map`]
    return hosts.has(id) ? [`${id}: is a seam row of this package, so it cannot be a host row`] : []
  })
}

/** The problems of an `applies` row: an allowed status, and evidence that exists unless the row is planned. */
function getAppliesProblems(row, root) {
  const problems = []
  if (!APPLIES_STATUSES.includes(row.status))
    problems.push("applies needs status met, partial or planned. Set the status to one of them.")
  const evidence = Array.isArray(row.evidence) ? row.evidence : []
  if (row.status !== "planned" && evidence.length === 0)
    problems.push(`${row.status} needs evidence. Add an evidence entry that names a file.`)
  for (const entry of evidence) problems.push(...getEvidenceProblems(entry, root))
  return problems
}

/** The problems of a `consumer` row: its status, its evidence, and a pointer to a heading that exists. */
function getConsumerProblems(row, root) {
  const problems = []
  if (row.status !== "consumer")
    problems.push("consumer needs status consumer. Set the status to consumer.")
  for (const entry of Array.isArray(row.evidence) ? row.evidence : []) {
    problems.push(...getEvidenceProblems(entry, root))
  }
  const [file, heading] = String(row.pointer ?? "").split("#")
  if (!file || !existsSync(path.join(root, file)))
    problems.push(`pointer file ${file} does not exist. Fix the pointer or write the file.`)
  else if (
    heading === undefined ||
    !getHeadingSlugs(readFileSync(path.join(root, file), "utf8")).has(getSlug(heading))
  ) {
    problems.push(
      `${file} has no heading ${JSON.stringify(heading)}. Add the heading or fix the pointer.`,
    )
  }
  return problems
}

/** The problems of a `not applicable` row: its status, a reason, a scope, and the four answers of a host row. */
function getNotApplicableProblems(row) {
  const problems = []
  if (row.status !== "not applicable")
    problems.push("not applicable needs status not applicable. Set the status to not applicable.")
  if (!getIsSentence(row.reason))
    problems.push("not applicable needs a reason. Write a reason as a full sentence.")
  if (!SCOPES.includes(row.scope))
    problems.push('not applicable needs a scope of "host" or "none". Set the scope to one of them.')
  if (row.scope === "host" && !ANSWERS.every((name) => getIsSentence(row.answers?.[name])))
    problems.push(
      `a host row needs the four answers: ${ANSWERS.join(", ")}. Write each answer as a full sentence.`,
    )
  return problems
}

/** What each applicability adds to the shared rules of a row. */
const BY_APPLICABILITY = {
  applies: getAppliesProblems,
  consumer: getConsumerProblems,
  "not applicable": getNotApplicableProblems,
}

/**
 * The problems of one row, as plain sentences. A row passes when it has none.
 * @param row - A row of the map.
 * @param root - The repository root that evidence and pointers are read under.
 */
export function getRowProblems(row, root) {
  const problems = []
  if (typeof row.id !== "string" || !ID.test(row.id))
    problems.push("id is not v<version>-<x>.<y>.<z>. Rename it to that form.")
  if (!APPLICABILITIES.includes(row.applicability))
    problems.push(
      `applicability ${row.applicability} is not allowed. Set it to one of the allowed values.`,
    )
  if (!STATUSES.includes(row.status))
    problems.push(`status ${row.status} is not allowed. Set it to one of the allowed values.`)
  if (!LEVELS.includes(row.level)) problems.push("level is not 1, 2 or 3. Set it to 1, 2 or 3.")
  if (typeof row.text !== "string" || row.text === "")
    problems.push("has no requirement text. Write the requirement text.")
  if (Object.hasOwn(BY_APPLICABILITY, row.applicability))
    problems.push(...BY_APPLICABILITY[row.applicability](row, root))
  if ((row.status === "partial" || row.status === "planned") && (!row.gap || !row.next))
    problems.push(`${row.status} needs a gap and a next step. Write both.`)
  return problems.map((text) => `${row.id}: ${text}`)
}

/**
 * The problems of the map as a whole: the header, every id once, and the ids matching the lists the map keeps of
 * what the standard holds (`idsByLevel`) and the counts it expects (`expected`). A row removed from `rows` shows up
 * here because the lists still name it.
 */
export function mapProblems(map) {
  const problems = []
  for (const key of ["standard", "version", "source", "read"]) {
    if (typeof map[key] !== "string" || map[key] === "")
      problems.push(`the map has no ${key}. Add it to the map header.`)
  }
  if (!Array.isArray(map.rows)) return [...problems, "the map has no rows. Add the rows array."]
  const ids = map.rows.map((row) => row.id)
  for (const id of ids.filter((each, index) => ids.indexOf(each) !== index)) {
    problems.push(`${id}: appears more than once. Remove the duplicate row.`)
  }
  for (const level of LEVELS) {
    const rows = map.rows.filter((row) => row.level === level)
    const listed = map.idsByLevel?.[String(level)]
    if (!Array.isArray(listed)) {
      problems.push(`the map lists no Level ${level} ids. Add the idsByLevel list for it.`)
      continue
    }
    const held = new Set(rows.map((row) => row.id))
    for (const id of listed.filter((each) => !held.has(each))) {
      problems.push(`${id}: Level ${level} row is missing. Add the row.`)
    }
    for (const id of rows.map((row) => row.id).filter((each) => !listed.includes(each))) {
      problems.push(
        `${id}: is not in the Level ${level} id list. Add the id to the list or remove the row.`,
      )
    }
    const expected = map.expected?.[String(level)]
    if (typeof expected !== "number")
      problems.push(`the map expects no Level ${level} count. Set the expected count.`)
    else if (listed.length !== expected)
      problems.push(
        `Level ${level} lists ${listed.length} ids, expected ${expected}. Fix the list or the expected count.`,
      )
  }
  return [...problems, ...getSeamProblems(map)]
}

/** Every problem of every row. */
export function getAllProblems(map, root) {
  return [...mapProblems(map), ...map.rows.flatMap((row) => getRowProblems(row, root))]
}

/**
 * Whether a consumer row is assisted: the package ships a helper, setting or default for the duty, a named test fails
 * without it, and a line in README.md or docs/ says what remains the app's duty.
 */
export function getIsAssisted(row) {
  return (
    row.applicability === "consumer" &&
    row.evidence?.some((entry) => entry.test !== undefined) === true &&
    /^(README\.md|GUIDE\.md|docs\/[^#]+)#./.test(String(row.pointer))
  )
}

/**
 * Everything that stops the public Level 1 line: a missing Level 1 row, a Level 1 row with a problem, and a Level 1
 * row that is partial or planned.
 */
export function getLevel1Failures(map, root) {
  const missing = mapProblems(map).filter((problem) =>
    problem.includes(": Level 1 row is missing."),
  )
  const rows = map.rows.filter((row) => row.level === 1)
  const open = rows
    .filter((row) => !LEVEL_1_STATUSES.includes(row.status))
    .map((row) => `${row.id}: Level 1 row is ${row.status}`)
  const unassisted = rows
    .filter((row) => row.applicability === "consumer" && !getIsAssisted(row))
    .map(
      (row) =>
        `${row.id}: Level 1 consumer row needs a named test and a README, guide or docs line`,
    )
  return [...missing, ...rows.flatMap((row) => getRowProblems(row, root)), ...open, ...unassisted]
}

/** The claim words a text uses, lower-cased, in the order of the list. */
export function claimWordsIn(text) {
  const lower = text.toLowerCase()
  return CLAIM_WORDS.filter((word) => lower.includes(word))
}

/** Counts per level: rows by status and the applicability split. */
export function getCounts(map) {
  const result = Object.create(null)
  for (const level of LEVELS) {
    const rows = map.rows.filter((row) => row.level === level)
    const byStatus = Object.fromEntries(STATUSES.map((status) => [status, 0]))
    for (const row of rows) byStatus[row.status] += 1
    const applies = rows.filter((row) => row.applicability === "applies")
    result[level] = {
      total: rows.length,
      byStatus,
      applies: applies.length,
      appliesMet: applies.filter((row) => row.status === "met").length,
    }
  }
  return result
}

/**
 * The figures of each level. Applicable rows are every row not marked not applicable, of either scope. A row is covered
 * when it is met or an assisted consumer row, and open otherwise. `host` rows are the application's duty and `none`
 * rows concern no application of the package; neither is ever counted as met or covered. The share is cut to one
 * decimal, never rounded up.
 */
export function getPercentages(map) {
  const result = Object.create(null)
  for (const level of LEVELS) {
    const rows = map.rows.filter((row) => row.level === level)
    const applicable = rows.filter((row) => row.applicability !== "not applicable")
    const met = applicable.filter((row) => row.status === "met").length
    const assisted = applicable.filter((row) => getIsAssisted(row)).length
    const covered = met + assisted
    result[level] = {
      applicable: applicable.length,
      met,
      assisted,
      open: applicable.length - covered,
      host: rows.filter((row) => row.scope === "host").length,
      none: rows.filter((row) => row.scope === "none").length,
      covered,
      coveredPercent:
        applicable.length === 0 ? 0 : Math.floor((covered * 1000) / applicable.length) / 10,
    }
  }
  return result
}
