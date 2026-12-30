// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The doc-comment rules the `DocComments` check adds to its core set (scripts/documentation/check.mjs). Each reads the
// manifest items the check already builds, so a fixed comment passes without a baseline update.
//
// - No `@see` points at a repository-relative path: npm readers cannot open it.
// - A constant and a class have an `@example` with a fenced code block.
// - Every optional member of an options type has `@defaultValue`. An options type is an interface named `*Options`,
//   `*Props`, `*Config`, `*Settings`, `*Init` or `*Params`; also the type of a function parameter named `options`,
//   `opts`, `config`, `settings`, `init`, `params`, `props` or `overrides`, unless a public function returns that type.
// - Every member of an exported interface has a summary.
// - An `https` `@see` or site `resources` link under the package's site resolves to a generated page, once the site
//   is built.

import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

/** The suffixes that make an interface an options type. */
export const OPTIONS_TYPE_NAME = /(?:Options|Props|Config|Settings|Init|Params)$/u

/** The parameter names whose type is an options type. */
const OPTIONS_PARAMETER_NAME = new Set([
  "options",
  "opts",
  "config",
  "settings",
  "init",
  "params",
  "props",
  "overrides",
])

/** A path as a repository writes it: `./x`, `../x`, a known top folder, or a file name with an extension. */
const RELATIVE_PATH =
  /(?:^|[\s([`"'])(?:\.{1,2}\/[^\s)\]`"']+|(?:specs|docs|src|test|tests|scripts|decisions|adr|\.github|\.repo-contract)\/[^\s)\]`"']+|(?:[\w.-]+\/)+[\w.-]+\.(?:mdx?|[cm]?[jt]sx?|json|ya?ml|html|txt)\b|[\w.-]+\.(?:mdx?|ya?ml|json)\b)/u

/**
 * @param {string} text - the text of one `@see` tag, with `{@link X}` already written as `X`.
 * @returns {boolean} whether it points at a repository-relative path, once its URLs are set aside.
 */
export function getSeesRelativePath(text) {
  return text.split(/https?:\/\/\S+/u).some((part) => RELATIVE_PATH.test(part))
}

/**
 * @param {Record<string, any>} item - an export or member as the manifest lists it.
 * @returns {string[]} what is wrong with its `@see` tags: each one that points at a repository-relative path.
 */
export function seeProblems(item) {
  if (item.see === undefined) return []
  return item.see
    .filter((/** @type {string} */ text) => getSeesRelativePath(text))
    .map(
      (/** @type {string} */ text) =>
        `@see "${text.replace(/\s+/gu, " ").trim()}" is a repository-relative path, which npm readers cannot open; link the published page by its full https URL, or an export with {@link Name}`,
    )
}

/**
 * @param {Record<string, any>} item - an export as the manifest lists it.
 * @returns {string[]} the problem when a constant or a class has no `@example` with a fenced code block.
 */
export function getExampleProblems(item) {
  if (item.kind !== "Variable" && item.kind !== "Class") return []
  return item.examples?.some((/** @type {{ language?: string }} */ e) => e.language)
    ? []
    : ["missing @example with a fenced code block"]
}

/**
 * @param {string} signature - a function's declaration on one line, such as `function f(a: A, b?: B): C`.
 * @returns {{ parameters: Map<string, string>, returns: string }} each parameter's type text by name, and the text
 *   after the parameter list.
 */
export function splitSignature(signature) {
  const open = signature.indexOf("(")
  /** @type {Map<string, string>} */
  const parameters = new Map()
  if (open < 0) return { parameters, returns: "" }
  const inside = signature.slice(open + 1)
  let depth = 1
  let start = 0
  for (const [index, char] of inside.split("").entries()) {
    if ("([{<".includes(char)) depth += 1
    // The `>` of an arrow closes nothing.
    else if (")]}>".includes(char) && inside.slice(index - 1, index + 1) !== "=>") depth -= 1
    if (depth === 0 || (char === "," && depth === 1)) {
      const match = /^(?:\.\.\.)?([\w$]+)\??:(.*)/su.exec(inside.slice(start, index).trim())
      if (match !== null) parameters.set(String(match[1]), String(match[2]).trim())
      start = index + 1
    }
    if (depth === 0) break
  }
  return { parameters, returns: inside.slice(start) }
}

/**
 * @param {Record<string, any>[]} items - every export the package ships, each once.
 * @returns {Set<string>} the exported interfaces that are options types, by name: those the suffix rule names, and each
 *   one a function takes in a parameter named like an option bag, unless a public function returns it.
 */
export function getOptionsTypes(items) {
  const interfaces = new Set(
    items.filter((item) => item.kind === "Interface").map((item) => String(item.name)),
  )
  const functions = items.filter((item) => item.kind === "Function")
  const split = functions.map((fn) => splitSignature(String(fn.signature)))
  const returned = new Set(
    split.flatMap(({ returns }) => [...returns.matchAll(/[\w$]+/gu)].map(([word]) => word)),
  )
  const found = new Set([...interfaces].filter((name) => OPTIONS_TYPE_NAME.test(name)))
  for (const { parameters } of split) {
    for (const [name, type] of parameters) {
      const typeName = /^[A-Za-z_$][\w$]*/u.exec(type)?.[0]
      if (OPTIONS_PARAMETER_NAME.has(name) && interfaces.has(typeName) && !returned.has(typeName))
        found.add(typeName)
    }
  }
  return found
}

/**
 * @param {Record<string, any>} item - an exported interface as the manifest lists it.
 * @param {boolean} options - whether it is an options type.
 * @returns {string[]} each member with no summary, and for an options type each optional property with no `@defaultValue`.
 */
export function getInterfaceMemberProblems(item, options) {
  /** @type {string[]} */
  const problems = []
  for (const member of Object.values(item.members ?? {})) {
    const name = String(member.name)
    const property = member.kind === "PropertySignature"
    if (!member.summary)
      problems.push(
        `${property ? "property" : "member"} ${name} has no summary. Add a one-line doc comment above it.`,
      )
    else if (options && property && member.optional === true && member.defaultValue === undefined)
      problems.push(
        `optional property ${name} has no @defaultValue. Add \`@defaultValue\` with the value it takes when unset.`,
      )
  }
  return problems
}

/**
 * @param {string} site - the site's base URL.
 * @param {string} text - a link as `@see` or `resources` writes it: an `https` URL or a site-relative path.
 * @returns {string | undefined} its path below the site's base; undefined when it points elsewhere.
 */
function getSitePathOf(site, text) {
  const base = site.replace(/\/+$/u, "")
  if (text.startsWith(`${base}/`)) return text.slice(base.length)
  return /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(text) || text.startsWith("//") ? undefined : text
}

/**
 * @param {string} root - the package.
 * @param {string[]} links - `https` `@see` URLs and site `resources` links.
 * @param {{ siteUrl: string, built: string }} where - the site's base URL, and the folder the site is built into
 *   (`docs`, which holds the landing page and the API site at `docs/api`).
 * @returns {string[]} one problem for each link under the site that names no generated page, or a page with no such anchor.
 *   Nothing is judged until the part of the site it points into is built: a link into `api/` waits for `docs/api`,
 *   any other for `docs/index.html`; with no build there is no page to resolve against.
 */
export function getUnresolvedSiteLinks(root, links, where) {
  const folder = path.join(root, where.built)
  const api = path.join(folder, "api")
  /** @type {string[]} */
  const problems = []
  for (const link of new Set(links)) {
    const sitePath = getSitePathOf(where.siteUrl, link)
    if (sitePath === undefined) continue
    const [page, fragment] = /** @type {[string, string | undefined]} */ (sitePath.split("#"))
    // Joined to `/` so `./x`, `/x` and `x` read the same, and `..` cannot leave the site.
    const relative = path.posix.join("/", decodeURIComponent(page.replace(/\?.*/su, ""))).slice(1)
    // A page of the API site is judged once the API site is built, a page of the landing site once that is.
    const built =
      relative === "api" || relative.startsWith("api/")
        ? existsSync(api)
        : existsSync(path.join(folder, "index.html"))
    if (!built) continue
    const candidates = [path.join(folder, relative), path.join(folder, relative, "index.html")]
    const file = candidates.find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    )
    if (file === undefined) {
      problems.push(
        `${link} names no page the built site holds (looked for ${path
          .relative(root, candidates[0] ?? folder)
          .split(path.sep)
          .join("/")}). Fix the link, or build the site again.`,
      )
    } else if (fragment !== undefined && fragment !== "" && file.endsWith(".html")) {
      const html = String(readFileSync(file))
      const anchors = [...html.matchAll(/\b(?:id|name)=(["'])(.*?)\1/gsu)].map((match) => match[2])
      if (!anchors.includes(fragment))
        problems.push(
          `${link} names a page the built site holds, but the page has no anchor "${fragment}". Fix the anchor.`,
        )
    }
  }
  return problems
}

/**
 * @param {string} root - the package.
 * @param {any} pkg - its parsed `package.json`.
 * @returns {{ siteUrl: string, resources: string[] } | undefined} the site's base URL (`docs/site.json` `siteUrl`, else
 *   `homepage`) and the `resources.items[].url` links; undefined when the package names no site.
 */
export function getSiteOf(root, pkg) {
  /** @type {any} */
  let site
  try {
    site = JSON.parse(String(readFileSync(path.join(root, "docs", "site.json"))))
  } catch {
    // No site content: the package's homepage, when it has one, names the site.
  }
  const siteUrl = [site?.siteUrl, pkg.homepage].find(
    (value) => typeof value === "string" && /^https:\/\//u.test(value),
  )
  if (siteUrl === undefined) return undefined
  const resources = Array.isArray(site?.resources?.items)
    ? site.resources.items
        .map((/** @type {{ url?: unknown }} */ item) => item?.url)
        .filter((url) => typeof url === "string")
    : []
  return { siteUrl, resources }
}
