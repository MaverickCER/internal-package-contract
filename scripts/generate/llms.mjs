// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// llms.txt, written from package.json and the README so the file an AI tool reads never disagrees with the
// package. It follows the llms.txt proposal, version 2.1 (https://llmstxt.org/), a community proposal and not a
// standard: an H1 with the package name (the one part the proposal requires), a blockquote with the description,
// then one H2 section for each README section that is a list of links, each line `- [name](url): notes`. A
// relative link becomes an absolute URL into the repository, because a reader of llms.txt has no folder to
// resolve it from; a link to an anchor on the same page is left out.
//
// `generate` keeps the file current when the package has one, and `generate --check` prints the difference from
// the file on disk, so a package that wrote its own llms.txt sees each line the generator would change before it
// runs `generate`. Delete the file to turn this off; create an empty llms.txt and run
// `internal-package-contract generate` to turn it on.

import { getRepositoryUrl } from "./citation.mjs"

/** The file name, at the package root. */
export const LLMS_FILE = "llms.txt"

/** A list line of the README: `- [name](target)` with optional `: notes`. */
const LINK_LINE = /^[-*] \[([^\]\n]+)\]\(([^)\s]+)\)(?::\s*(\S.*))?$/u

/**
 * @param {string} target - a link target from the README.
 * @param {string | undefined} base - the repository's https URL.
 * @returns {{ url?: string, needsBase?: true }} the absolute URL; nothing for a same-page anchor.
 */
function getAbsolute(target, base) {
  if (target.startsWith("#")) return {}
  if (/^[a-z][a-z\d+.-]*:/iu.test(target)) return { url: target }
  if (base === undefined) return { needsBase: true }
  const file = target.replace(/^\.\//u, "")
  return { url: `${base}/blob/HEAD/${file}` }
}

/**
 * @param {string} readme - the README's text.
 * @returns {{ heading: string, links: { name: string, target: string, notes?: string }[] }[]} each `## ` section
 *   that holds at least one link line, with its link lines in order.
 */
export function linkSections(readme) {
  const sections = []
  let current
  let fenced = false
  for (const line of readme.split(/\r?\n/u)) {
    if (line.trimStart().startsWith("```")) fenced = !fenced
    if (fenced) continue
    const heading = /^## (.+)/u.exec(line)?.[1]
    if (heading !== undefined) {
      current = { heading: heading.trimEnd(), links: [] }
      sections.push(current)
      continue
    }
    if (line.startsWith("# ")) current = undefined
    const link = LINK_LINE.exec(line)
    if (link !== null)
      current?.links.push({ name: String(link[1]), target: String(link[2]), notes: link[3] })
  }
  return sections.filter((section) => section.links.length > 0)
}

/**
 * @param {any} pkg - the parsed `package.json`.
 * @param {string | undefined} readme - the README's text, if the package has one.
 * @returns {{ problems: string[], text: string }} the file's text, or what stops it being written.
 */
export function getLlmsFile(pkg, readme) {
  /** @type {string[]} */
  const problems = []
  const name = typeof pkg?.name === "string" ? pkg.name.trim() : ""
  const description = typeof pkg?.description === "string" ? pkg.description.trim() : ""
  if (name === "")
    problems.push(`${LLMS_FILE} opens with the package name. Set "name" in package.json.`)
  if (description === "")
    problems.push(
      `${LLMS_FILE} quotes the package description under its title. Set "description" in package.json.`,
    )
  const base = getRepositoryUrl(pkg?.repository)
  const parts = [`# ${name}`, `> ${description.replaceAll(/\s*\n\s*/gu, " ")}`]
  for (const section of readme === undefined ? [] : linkSections(readme)) {
    const lines = []
    for (const link of section.links) {
      const { url, needsBase } = getAbsolute(link.target, base)
      if (needsBase === true) {
        problems.push(
          `README.md section "${section.heading}" links ${JSON.stringify(link.target)}, which ${LLMS_FILE} must give as a full URL. Set "repository" in package.json to the GitHub repository.`,
        )
        continue
      }
      if (url !== undefined)
        lines.push(`- [${link.name}](${url})${link.notes === undefined ? "" : `: ${link.notes}`}`)
    }
    if (lines.length > 0) parts.push(`## ${section.heading}\n\n${lines.join("\n")}`)
  }
  return { problems, text: problems.length > 0 ? "" : `${parts.join("\n\n")}\n` }
}
