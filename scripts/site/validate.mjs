// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The bar `docs/site.json` must meet before `site` writes anything and before `LandingPage` passes. It is
// mechanical on purpose. It cannot judge whether copy is good. It does refuse what makes a page useless to a
// decision-maker:
//
//   - A missing section, field or list.
//   - A hero outcome that is not one sentence, or a hero over its word limit.
//   - A quick start that does not install the package.
//   - A `guarantees` entry with no `scope` of its own.
//   - A pre-1.0 package with no `maturity` note.
//   - A brief sentence too long for a non-specialist.
//   - A URL that is neither https nor relative.
//   - Placeholder text (TODO, TBD, FIXME, lorem ipsum).
//
//   - A site description or hero heading whose first sentence is over the first-sentence word limit.
//
// Every problem is returned, not only the first.

import { getFirstSentenceProblems } from "../first-sentence.mjs"

export const MAX_HERO_WORDS = 80
export const MAX_INSTALL_COMMANDS = 3
export const MAX_BRIEF_SENTENCE_WORDS = 30
export const MIN_SCOPE_CHARS = 20
const PLACEHOLDER = /\bTODO\b|\bTBD\b|\bFIXME\b|lorem ipsum/i

/** The head fields every page needs, each with what to set it to when it is missing. */
const REQUIRED_HEAD = {
  siteUrl:
    "the https address the site is served from, ending in a slash (for example https://owner.github.io/name/); it is the base of every page's canonical link.",
  repoUrl:
    "the https address of the repository; the page's structured data names it as the code repository.",
  title: "the page title shown in browser tabs and search results.",
  description:
    "one or two sentences that say what the package does; it is the page's meta description.",
}

/** Required text fields, by section. */
const REQUIRED_TEXT = {
  hero: ["eyebrow", "heading", "lede", "support", "outcome"],
  install: ["label"],
  problem: ["eyebrow", "heading", "lede", "listLabel", "conclusion", "closing"],
  model: ["eyebrow", "heading", "lede", "flowDescription", "note"],
  guarantees: ["eyebrow", "heading", "lede"],
  comparison: ["eyebrow", "heading", "lede", "caption"],
  demo: ["eyebrow", "heading", "intro", "command", "output", "explanation"],
  adoption: ["eyebrow", "heading", "lede", "calloutTitle"],
  resources: ["eyebrow", "heading", "lede"],
  brief: ["heading", "oneLine", "problem", "whatItDoes", "whatItCosts", "whatWeAsk"],
  fit: ["eyebrow", "heading", "lede"],
  footer: ["copyright"],
}

/** Lists that must have at least one entry, as `section.field`. */
const REQUIRED_LISTS = [
  "problem.items",
  "model.flow",
  "comparison.rows",
  "adoption.steps",
  "resources.items",
  "brief.whyItMatters",
  "brief.whatCouldGoWrong",
]

const SECTIONS = [
  "hero",
  "install",
  "cta",
  "problem",
  "model",
  "guarantees",
  "comparison",
  "demo",
  "adoption",
  "resources",
  "brief",
  "fit",
  "footer",
]

/** Every top-level key of `docs/site.json` the renderer reads. Any other key is refused, so a misspelt one is not lost. */
export const SITE_KEYS = [
  "siteUrl",
  "repoUrl",
  "title",
  "description",
  "ogImage",
  "maturity",
  "programmingLanguage",
  ...SECTIONS,
]

/**
 * @param {string} text
 * @returns {number} the number of whitespace-separated words.
 */
export function getWordCount(text) {
  return (text.match(/\S+/g) ?? []).length
}

const getIsText = (value) => typeof value === "string" && value.trim() !== ""
const getIsLink = (url) =>
  typeof url === "string" && (/^https:\/\/\S+$/.test(url) || /^(?!\/\/)[^:\s]+$/.test(url))

/** Every `url` in the tree, as `[path, value]`. */
function* getUrlsIn(node, at) {
  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* getUrlsIn(item, `${at}[${String(i)}]`)
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      const next = at === "" ? key : `${at}.${key}`
      if (key === "url") yield [next, value]
      else yield* getUrlsIn(value, next)
    }
  }
}

/** Every string in the tree, as `[path, value]`. */
function* getStringsIn(node, at) {
  if (typeof node === "string") yield [at, node]
  else if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* getStringsIn(item, `${at}[${String(i)}]`)
  } else if (node !== null) {
    // A number or boolean has no entries, and parsed JSON holds no undefined; only null needs ruling out.
    for (const [key, value] of Object.entries(node))
      yield* getStringsIn(value, at === "" ? key : `${at}.${key}`)
  }
}

function getLongSentence(text) {
  return text
    .split(/[.!?]\s/)
    .map(getWordCount)
    .find((words) => words > MAX_BRIEF_SENTENCE_WORDS)
}

/**
 * @param {Record<string, any>} site - the parsed `docs/site.json`.
 * @param {{ name: string, version: string }} pkg - the package's own name and version.
 * @returns {string[]} every problem found, empty when the content meets the bar.
 */
export function validateSite(site, pkg) {
  if (site === null || typeof site !== "object" || Array.isArray(site)) {
    return ["The site content must be a JSON object."]
  }
  const errors = []
  const unknown = Object.keys(site).filter((key) => !SITE_KEYS.includes(key))
  if (unknown.length > 0) {
    errors.push(
      `${unknown.map((key) => JSON.stringify(key)).join(", ")} ${unknown.length === 1 ? "is not a key" : "are not keys"} the site reads. Fix the name or remove it; the keys are ${SITE_KEYS.join(", ")}.`,
    )
  }
  for (const [key, fix] of Object.entries(REQUIRED_HEAD)) {
    if (!getIsText(site[key])) errors.push(`${key} is required. Set it in docs/site.json to ${fix}`)
  }
  for (const key of ["siteUrl", "repoUrl"]) {
    if (getIsText(site[key]) && !/^https:\/\/\S+$/.test(site[key]))
      errors.push(`${key} must be an https URL. Set an https URL.`)
  }
  if (/^https:\/\/\S*[^\s/]$/.test(site.siteUrl))
    errors.push(
      `siteUrl must end with a slash, because each page's canonical link is built from it. Change it to "${site.siteUrl}/".`,
    )
  if (site.programmingLanguage !== undefined && !getIsText(site.programmingLanguage))
    errors.push(
      'programmingLanguage must be text such as "TypeScript". Remove it to let the page read the language from package.json.',
    )
  for (const key of SECTIONS) {
    if (!site[key]) errors.push(`${key} is required. Add the section.`)
  }

  for (const [section, fields] of Object.entries(REQUIRED_TEXT)) {
    if (!site[section]) continue
    for (const field of fields) {
      if (!getIsText(site[section][field])) errors.push(`${section}.${field} is required. Add it.`)
    }
  }
  for (const path of REQUIRED_LISTS) {
    const [section, field] = path.split(".")
    if (!site[section]) continue
    if (!Array.isArray(site[section][field]) || site[section][field].length === 0) {
      errors.push(
        `${path} needs at least one ${field === "rows" ? "row" : field === "steps" ? "step" : "item"}. Add one.`,
      )
    }
  }

  errors.push(...getFirstSentenceProblems("description", site.description))
  errors.push(...getFirstSentenceProblems("hero.heading", site.hero?.heading))

  if (site.hero && getIsText(site.hero.outcome)) {
    const outcome = site.hero.outcome.trim()
    if (!/[.!?]$/.test(outcome) || /[.!?]\s+\S/.test(outcome))
      errors.push("hero.outcome must be a single sentence. Write one sentence.")
  }
  if (site.hero && getIsText(site.hero.lede) && getIsText(site.hero.support)) {
    const total = getWordCount(site.hero.lede) + getWordCount(site.hero.support)
    if (total > MAX_HERO_WORDS) {
      errors.push(
        `hero.lede and hero.support together are ${String(total)} words; keep them to ${String(MAX_HERO_WORDS)} or fewer.`,
      )
    }
  }

  if (site.install) {
    const commands = site.install.commands
    if (!Array.isArray(commands) || commands.length === 0)
      errors.push("install.commands needs at least one command. Add one.")
    else {
      if (commands.length > MAX_INSTALL_COMMANDS) {
        errors.push(
          `install.commands has ${String(commands.length)} commands; a quick start is at most ${String(MAX_INSTALL_COMMANDS)}. Remove the extra ones.`,
        )
      }
      if (!String(commands[0]).includes(pkg.name))
        errors.push(`install.commands[0] must install "${pkg.name}". Fix the first command.`)
    }
  }

  if (site.cta) {
    for (const key of ["primary", "secondary"]) {
      if (!site.cta[key]) errors.push(`cta.${key} is required. Add it.`)
      else if (!getIsText(site.cta[key].label)) errors.push(`cta.${key}.label is required. Add it.`)
    }
  }
  if (site.cta?.primary && Array.isArray(site.resources?.items)) {
    for (const [i, item] of site.resources.items.entries()) {
      if (item.url === site.cta.primary.url) {
        errors.push(
          `resources.items[${String(i)}].url repeats the primary call to action; the README is linked from the hero and the close only. Remove the item or change its url.`,
        )
      }
    }
  }
  if (Array.isArray(site.resources?.items)) {
    for (const [i, item] of site.resources.items.entries()) {
      for (const field of ["title", "description", "label"]) {
        if (!getIsText(item[field]))
          errors.push(`resources.items[${String(i)}].${field} is required. Add it.`)
      }
    }
  }

  if (site.guarantees) {
    const items = site.guarantees.items
    if (!Array.isArray(items) || items.length === 0)
      errors.push("guarantees.items needs at least one guarantee. Add one.")
    else {
      for (const [i, item] of items.entries()) {
        const at = `guarantees.items[${String(i)}]`
        for (const field of ["claim", "linkLabel", "url"]) {
          if (!getIsText(item[field])) errors.push(`${at}.${field} is required. Add it.`)
        }
        if (!getIsText(item.scope) || item.scope.trim().length < MIN_SCOPE_CHARS) {
          errors.push(
            `${at}.scope must say what the guarantee covers and what it does not (at least ${String(MIN_SCOPE_CHARS)} characters). Write a fuller scope.`,
          )
        }
      }
    }
  }

  if (site.comparison) {
    const columns = site.comparison.columns
    if (!Array.isArray(columns) || columns.length < 2)
      errors.push("comparison.columns needs at least 2 columns. Add the columns.")
    else if (Array.isArray(site.comparison.rows)) {
      for (const [i, row] of site.comparison.rows.entries()) {
        if (!Array.isArray(row) || row.length !== columns.length) {
          const cells = Array.isArray(row) ? row.length : 0
          errors.push(
            `comparison.rows[${String(i)}] has ${String(cells)} cells; expected ${String(columns.length)}, one per column. Fix the row.`,
          )
        }
      }
    }
  }

  if (site.adoption?.notFor) {
    for (const field of ["title", "text"]) {
      if (!getIsText(site.adoption.notFor[field]))
        errors.push(`adoption.notFor.${field} is required. Add it.`)
    }
  }

  if (site.demo) {
    if (!site.demo.source) errors.push("demo.source is required. Add it.")
    else
      for (const field of ["label", "url"])
        if (!getIsText(site.demo.source[field]))
          errors.push(`demo.source.${field} is required. Add it.`)
  }

  const major = /^(\d+)\./.exec(String(pkg.version))
  if ((major === null || Number(major[1]) === 0) && !getIsText(site.maturity)) {
    errors.push(
      `maturity is required while the package is below 1.0.0 (version ${String(pkg.version)}). Add a maturity statement.`,
    )
  }

  if (site.brief) {
    for (const key of ["oneLine", "problem", "whatItDoes", "whatItCosts", "whatWeAsk"]) {
      const words = getIsText(site.brief[key]) ? getLongSentence(site.brief[key]) : undefined
      if (words !== undefined)
        errors.push(
          `brief.${key} has a sentence of ${String(words)} words; keep each to ${String(MAX_BRIEF_SENTENCE_WORDS)} or fewer so a non-specialist can read it.`,
        )
    }
    for (const key of ["whyItMatters", "whatCouldGoWrong"]) {
      if (!Array.isArray(site.brief[key])) continue
      for (const [i, text] of site.brief[key].entries()) {
        const words = getIsText(text) ? getLongSentence(text) : undefined
        if (words !== undefined)
          errors.push(
            `brief.${key}[${String(i)}] has a sentence of ${String(words)} words; keep each to ${String(MAX_BRIEF_SENTENCE_WORDS)} or fewer so a non-specialist can read it.`,
          )
      }
    }
  }

  for (const [path, url] of getUrlsIn(site, "")) {
    if (!getIsLink(url))
      errors.push(
        `${path} must be an https URL or a relative path. Set an https URL or a relative path.`,
      )
  }
  for (const [path, text] of getStringsIn(site, "")) {
    const match = PLACEHOLDER.exec(text)
    if (match)
      errors.push(
        `${path} contains placeholder text ("${match[0]}"). Replace it with the real text.`,
      )
  }
  return errors
}
