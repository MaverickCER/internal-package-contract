// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The "works-with" region: the sibling packages a package works with, from one catalog (ecosystem-catalog.mjs) and
// the package's own declaration in package.json:
//
//   "internal-package-contract": { "ecosystem": { "summary": "<one line about itself>", "bridges": ["./env", "./data-cap"] } }
//
// A bridge path names the sibling it connects to by any of its path segments (`./server/data-cap` is data-cap's
// bridge). A package that declares no bridge lists every sibling. The wording is "works with": nothing here makes a
// sibling a dependency.

import { ECOSYSTEM_CATALOG } from "./ecosystem-catalog.mjs"

const FIX = 'Add { "summary": "<one line about the package>", "bridges": ["./env"] }.'

/**
 * @param {any} pkg - the parsed `package.json`.
 * @returns {{ problems: string[], markdown: string }} the region's body, or what stops it being written.
 */
export function getWorksWithRegion(pkg) {
  const own = pkg?.["internal-package-contract"]?.ecosystem
  const where = 'package.json "internal-package-contract.ecosystem"'
  if (own === undefined) {
    return {
      problems: [`${where} is missing, and the "works-with" region reads it. ${FIX}`],
      markdown: "",
    }
  }
  if (own === null || typeof own !== "object" || Array.isArray(own)) {
    return { problems: [`${where} must be an object. ${FIX}`], markdown: "" }
  }
  const problems = []
  const unknown = Object.keys(own).filter((key) => key !== "summary" && key !== "bridges")
  if (unknown.length > 0) {
    problems.push(
      `${where} has a key that is not read: ${unknown.map((key) => JSON.stringify(key)).join(", ")}. Remove it; the keys are "summary" and "bridges".`,
    )
  }
  if (typeof own.summary !== "string" || own.summary.trim() === "" || /[\r\n]/u.test(own.summary)) {
    problems.push(`${where}.summary must be one non-empty line about the package. Write it.`)
  }
  const bridges = own.bridges ?? []
  if (
    !Array.isArray(bridges) ||
    bridges.some((bridge) => typeof bridge !== "string" || !/^\.\/[^\s]+$/u.test(bridge))
  ) {
    problems.push(
      `${where}.bridges must be a list of import paths such as "./env" or "./server/data-cap". Fix each entry to start with "./".`,
    )
  }
  if (problems.length > 0) return { problems, markdown: "" }

  const name = typeof pkg.name === "string" ? pkg.name : ""
  const siblings = ECOSYSTEM_CATALOG.filter(
    (sibling) => sibling.npm !== name && sibling.id !== name,
  )
  /** @type {Map<string, string[]>} sibling id -> the bridge paths that connect to it */
  const paths = new Map()
  for (const bridge of bridges) {
    const found = getSiblingFor(bridge, siblings)
    if (found === undefined) {
      problems.push(
        `${where}.bridges: "${bridge}" names no sibling package. Name one of ${siblings.map((s) => s.id).join(", ")} in the path, or remove the entry.`,
      )
      continue
    }
    paths.set(found.id, [...(paths.get(found.id) ?? []), `${name}/${bridge.slice(2)}`])
  }
  if (problems.length > 0) return { problems, markdown: "" }

  const listed =
    bridges.length === 0 ? siblings : siblings.filter((sibling) => paths.has(sibling.id))
  const lines = listed.map((sibling) => getSiblingLine(sibling, paths.get(sibling.id)))
  return {
    problems: [],
    markdown: [
      own.summary.trim(),
      "",
      "Works with these packages and needs none of them:",
      "",
      ...lines,
    ].join("\n"),
  }
}

/**
 * @param {string} bridge - an import path such as `./server/data-cap`.
 * @param {readonly import("./ecosystem-catalog.mjs").Sibling[]} siblings
 * @returns {import("./ecosystem-catalog.mjs").Sibling | undefined} the sibling a path segment names, last segment first.
 */
function getSiblingFor(bridge, siblings) {
  for (const segment of bridge.split("/").reverse()) {
    const key = segment.toLowerCase()
    const found = siblings.find((sibling) => [sibling.id, ...sibling.aliases].includes(key))
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * @param {import("./ecosystem-catalog.mjs").Sibling} sibling
 * @param {string[] | undefined} paths - the package's own import paths that connect to it, if it declares any.
 * @returns {string} one list item.
 */
export function getSiblingLine(sibling, paths) {
  const installed = `\`${sibling.npm ?? sibling.id}\``
  const connects =
    paths === undefined ? "" : `; connects through ${paths.map((p) => `\`${p}\``).join(", ")}`
  return `- **${sibling.label}:** ${sibling.summary} with [${sibling.id}](${sibling.repository}) (${installed}${connects}).`
}
