// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The rules of the `DocComments` check, read from the same API model the documentation manifest is built from: each
// target's `current.api.json` when ApiContract has written it, so a fixed comment passes without a baseline update.
// What a developer sees on hover is the comment these rules hold to, so a gap here is an empty hover there.
//
// - Every public or beta export has a summary.
// - A function has an `@param` with text for each parameter, `@returns` with text unless it returns nothing (`void`,
//   `undefined`, `never`, a promise of `void` or `undefined`, or an assertion), and an `@example` with a fenced code block.
// - Every member of an exported interface has a summary, and each optional property of an options type an
//   `@defaultValue`. An options type is an interface named `*Options`, `*Props`, `*Config`, `*Settings`, `*Init` or
//   `*Params`, or the type of a parameter named `options`, `opts`, `config`, `settings`, `init`, `params`, `props` or
//   `overrides` that no public function returns.
// - A constant and a class have an `@example` with a fenced code block.
// - No `@see` points at a repository-relative path, which npm readers cannot open.
// - Once the site is built (`docs/`), each `https` `@see` and each `resources` link under the site's URL names a page
//   the build holds.
// - No text promises what a library cannot (`compliant`, `certified`, `military-grade`, `audit-proof` and the like)
//   outside a negation or quotes.
// - docs/surface.json has a `legalSurface` list: the exports and properties (`Interface.property`) whose use carries
//   legal weight, `[]` when none does. Each listed one has `@legalConsiderations` and `@tradeoffs`.
// - Every `@legalConsiderations` block uses the fixed labels in order, has its "Default and why:" line and a read date
//   for each rule it names; each block holds at most 8 lines.
//
// Which `@error` codes a function documents is error-cap's to check: its `syncDocs` reads the return types.

import { readFileSync } from "node:fs"
import path from "node:path"

import {
  getExampleProblems,
  getInterfaceMemberProblems,
  getOptionsTypes,
  seeProblems,
  getSiteOf,
  getUnresolvedSiteLinks,
} from "./gate-rules.mjs"
import { buildManifest, getUniqueExports } from "./manifest.mjs"

/** The labels a `@legalConsiderations` line starts with, in the order they appear. */
const LEGAL_LABELS = [
  "Data it touches:",
  "Rules that commonly apply:",
  "Default and why:",
  "If you enable or change it:",
]
const LABEL_LIST = LEGAL_LABELS.map((label) => `"${label}"`)
const NEEDS_LEGAL = `@legalConsiderations with the lines ${LABEL_LIST.slice(0, -1).join(", ")} and ${String(LABEL_LIST.at(-1))}`
const NEEDS_TRADEOFFS = "@tradeoffs: what each setting gains and costs"
const READ_DATE = /\(read \d{4}-\d{2}-\d{2}\)/u
const MAX_TAG_LINES = 8

/**
 * Words that promise what a library cannot: whether a product complies is its owner's to decide. A negation in the
 * same clause ("not certified") is the honest form and passes, and so is a quoted mention. "Guarantee" is left out:
 * in technical docs it names a property the code keeps (an ordering or atomicity guarantee).
 */
const PROMISE =
  /\b(compliant|compliance-ready|certified|bank-grade|military-grade|legal-grade|audit-proof|100% secure)(?![\w-])/giu
/** Marks that make a word a quoted mention rather than a claim. */
const QUOTES = new Set(['"', "'", "`", "\u201C", "\u201D", "\u2018", "\u2019"])
const NEGATION = /\b(?:not|no|never|nothing|without|nor)\b[^.;:]*$/iu

/**
 * @param {Record<string, any>} item - an export or member as the manifest lists it.
 * @returns {string[]} every text a reader sees for it: summary, remarks, parameters, return, errors and the rest.
 */
function getTextsOf(item) {
  return [
    item.summary,
    item.remarks,
    item.returns,
    item.defaultValue,
    item.deprecated,
    item.legalConsiderations,
    item.tradeoffs,
    item.see,
    item.throws,
    item.params?.map((/** @type {{ text: string }} */ p) => p.text),
    item.errors?.map((/** @type {{ message: string }} */ e) => e.message),
    item.examples?.map((/** @type {{ title?: string }} */ e) => e.title),
    ...Object.values(item.members ?? {}).flatMap((member) => [
      member.summary,
      member.remarks,
      member.legalConsiderations,
      member.tradeoffs,
    ]),
  ]
    .flat()
    .filter((text) => typeof text === "string")
}

/**
 * @param {Record<string, any>} item
 * @returns {string[]} the promising words its texts use outside a negation, lower case, each once, in reading order.
 */
function getPromisesOf(item) {
  const found = new Set()
  for (const text of getTextsOf(item)) {
    for (const match of text.matchAll(PROMISE)) {
      const before = text.charAt(match.index - 1)
      const after = text.charAt(match.index + match[0].length)
      const quoted = QUOTES.has(before) && QUOTES.has(after)
      if (!quoted && !NEGATION.test(text.slice(0, match.index))) found.add(match[1].toLowerCase())
    }
  }
  return [...found]
}

/**
 * @param {Record<string, any>} item - an export or member as the manifest lists it.
 * @returns {boolean} whether its declared return is nothing a caller reads.
 */
function getReturnsNothing(item) {
  // `asserts x` and `asserts x is T` return nothing; a bare `x is T` returns a boolean, so it needs @returns.
  return /\)\s*:\s*(?:void|undefined|never|Promise<(?:void|undefined)>|asserts\s[^:]*)$/u.test(
    String(item.signature),
  )
}

/**
 * @param {Record<string, any>} item
 * @returns {string[]} the parameter names in its signature, in order; destructured ones by their `@param` name.
 */
function getParameterNames(item) {
  return (item.parameters ?? []).map((/** @type {{ parameterName: string }} */ parameter) =>
    String(parameter.parameterName),
  )
}

/**
 * @param {Record<string, any>} doc - an export or member as the manifest lists it.
 * @returns {string[]} how its `@legalConsiderations` and `@tradeoffs` blocks break the format, if it has them.
 */
function getLegalFormatProblems(doc) {
  /** @type {string[]} */
  const problems = []
  if (typeof doc.legalConsiderations === "string") {
    const lines = doc.legalConsiderations.split("\n")
    let last = -1
    lines.forEach((line, index) => {
      const label = LEGAL_LABELS.findIndex((each) => line.startsWith(`- ${each}`))
      if (label <= last)
        problems.push(
          `@legalConsiderations line ${String(index + 1)} starts "${line}"; each line starts with "- " and then one of ${LABEL_LIST.join(", ")}, in that order. Write the line to start that way.`,
        )
      else last = label
    })
    if (!lines.some((line) => line.startsWith(`- ${String(LEGAL_LABELS[2])}`)))
      problems.push(
        `@legalConsiderations has no "${String(LEGAL_LABELS[2])}" line; it says what the default does and why. Add that line.`,
      )
    const rules = lines.find((line) => line.startsWith(`- ${String(LEGAL_LABELS[1])}`))
    if (rules !== undefined && rules.split(";").some((rule) => !READ_DATE.test(rule)))
      problems.push(
        `@legalConsiderations "${String(LEGAL_LABELS[1])}" gives no read date; end each rule with the day it was read, as (read 2026-12-22). Add the date to each rule.`,
      )
  }
  for (const tag of /** @type {const} */ (["legalConsiderations", "tradeoffs"])) {
    const count = typeof doc[tag] === "string" ? doc[tag].split("\n").length : 0
    if (count > MAX_TAG_LINES)
      problems.push(
        `@${tag} has ${String(count)} lines; keep it to ${String(MAX_TAG_LINES)} and link longer reasoning with @see`,
      )
  }
  return problems
}

/**
 * @param {string} cwd - the package.
 * @returns {{ problem?: string, names: unknown[] }} the `legalSurface` list in docs/surface.json, or why there is none.
 */
function getLegalSurfaceOf(cwd) {
  /** @type {any} */
  let surface
  try {
    surface = JSON.parse(readFileSync(path.join(cwd, "docs", "surface.json")).toString())
  } catch {
    // No file, or no JSON in it: no list either way.
  }
  const names = surface?.legalSurface
  return Array.isArray(names)
    ? { names }
    : {
        names: [],
        problem:
          'docs/surface.json: no "legalSurface" list. List the exports and properties whose use carries legal weight, such as reading storage or keeping personal data, by name or as Interface.property, or write [] when there are none.',
      }
}

/**
 * @param {{ entry: any, item: Record<string, any> }} found - one export and the entry it is listed under.
 * @returns {{ entry: any, item: Record<string, any> }[]} the export, then, for a namespace, each member it ships, named
 *   as a caller writes it (`namespace.member`), so a member is held to every rule a top-level export is.
 */
function wrapWithNamespaceMembers(found) {
  if (found.item.kind !== "Namespace") return [found]
  return [
    found,
    ...(found.item.members ?? []).flatMap((/** @type {Record<string, any>} */ member) =>
      wrapWithNamespaceMembers({
        entry: found.entry,
        item: { ...member, name: `${String(found.item.name)}.${String(member.name)}` },
      }),
    ),
  ]
}

/**
 * @param {string} cwd - the package.
 * @param {Record<string, any>} pkg - its parsed `package.json`.
 * @returns {string[]} each gap as `<specifier> <export>: <problem>`.
 */
export function getDocCommentProblems(cwd, pkg) {
  const { problems, manifest } = buildManifest(cwd, pkg, { parameters: true, preferCurrent: true })
  if (manifest === undefined) return problems
  /** @type {string[]} */
  const found = []
  const legal = getLegalSurfaceOf(cwd)
  if (legal.problem !== undefined) found.push(legal.problem)
  const listed = new Set(legal.names.map(String))
  const matched = new Set()
  const everything = getUniqueExports(manifest).flatMap(wrapWithNamespaceMembers)
  const options = getOptionsTypes(everything.map(({ item }) => item))
  for (const { entry, item } of everything) {
    const report = (/** @type {string} */ problem) =>
      found.push(`${entry.specifier} ${String(item.name)}: ${problem}`)
    if (!item.summary) report("missing summary")
    if (item.kind === "Function") {
      for (const name of getParameterNames(item)) {
        const param = item.params?.find((/** @type {{ name: string }} */ p) => p.name === name)
        if (param === undefined) report(`missing @param ${name}`)
        else if (!param.text) report(`@param ${name} has no text`)
      }
      if (!getReturnsNothing(item) && !item.returns) report("missing @returns")
      if (!item.examples?.some((/** @type {{ language?: string }} */ e) => e.language))
        report("missing @example with a fenced code block")
    }
    for (const problem of getExampleProblems(item)) report(problem)
    if (item.kind === "Interface")
      for (const problem of getInterfaceMemberProblems(item, options.has(String(item.name))))
        report(problem)
    for (const problem of seeProblems(item)) report(problem)
    for (const problem of getLegalFormatProblems(item)) report(problem)
    const name = String(item.name)
    if (listed.has(name)) {
      matched.add(name)
      if (item.legalConsiderations === undefined)
        report(`listed in legalSurface, so it needs ${NEEDS_LEGAL}`)
      if (item.tradeoffs === undefined)
        report(`listed in legalSurface, so it needs ${NEEDS_TRADEOFFS}`)
    }
    // A namespace's members are checked as exports of their own, by withNamespaceMembers.
    const members = Object.values(item.members ?? {}).filter(() => item.kind !== "Namespace")
    for (const member of members) {
      const memberName = String(member.name)
      for (const problem of getLegalFormatProblems(member))
        report(`property ${memberName}: ${problem}`)
      for (const problem of seeProblems(member)) report(`member ${memberName}: ${problem}`)
      if (!listed.has(`${name}.${memberName}`)) continue
      matched.add(`${name}.${memberName}`)
      if (member.legalConsiderations === undefined)
        report(`property ${memberName} is listed in legalSurface, so it needs ${NEEDS_LEGAL}`)
      if (member.tradeoffs === undefined)
        report(`property ${memberName} is listed in legalSurface, so it needs ${NEEDS_TRADEOFFS}`)
    }
    for (const word of getPromisesOf(item))
      report(
        `"${word}" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"`,
      )
  }
  const site = getSiteOf(cwd, pkg)
  if (site !== undefined) {
    const seeLinks = everything
      .flatMap(({ item }) => [item, ...Object.values(item.members ?? {})])
      .flatMap(({ see }) => see)
    const urls = seeLinks.flatMap((text) =>
      [...String(text).matchAll(/https:\/\/[^\s)>\]"']+/gu)].map((match) =>
        String(match[0]).replace(/[.,;:]+$/u, ""),
      ),
    )
    found.push(
      ...getUnresolvedSiteLinks(cwd, [...urls, ...site.resources], {
        siteUrl: site.siteUrl,
        built: "docs",
      }),
    )
  }
  for (const name of legal.names)
    if (!matched.has(name))
      found.push(
        `docs/surface.json: legalSurface lists ${JSON.stringify(name)}, which is no public export or property. Write an export's name or Interface.property.`,
      )
  return found
}
