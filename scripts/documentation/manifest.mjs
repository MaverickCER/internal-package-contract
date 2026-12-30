// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A package's documentation as data: `documentation.json`, shipped with the package and exported as
// `<package>/documentation.json`. It is written by `internal-package-contract generate` when the package exports
// that file, and `generate --check` (the `GeneratedRegions` check) keeps it current.
//
// Everything comes from what the gate already holds. The entry points are the package's exports. The API of each
// is its committed API Extractor baseline (`.repo-contract/api-contract/<folder>/baseline.api.json`, `Public` and
// `Beta` members). The text is the TSDoc those members carry. No second parse of the source, and no new tool run.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { escapeRegExp } from "../escape-regexp.mjs"
import { getBaselineFolder, getPublicNames, getSignatureOf } from "../skill/facts.mjs"

/** The export a package declares to ship its manifest; its target is where the file is written. */
export const MANIFEST_EXPORT = "./documentation.json"

/** Shown with every `@legalConsiderations` block: in documentation.json, the hover, the API site and the landing page. */
export const LEGAL_NOTICE =
  "This is not legal advice. Check your obligations with a qualified adviser."

/** The shape version of the manifest. A change a reader must know about raises it. */
export const MANIFEST_VERSION = 1

/** Tags that say something about an export but carry no text a reader needs. */
const MODIFIERS = new Set([
  "alpha",
  "beta",
  "eventProperty",
  "experimental",
  "internal",
  "module",
  "override",
  "packageDocumentation",
  "privateRemarks",
  "public",
  "readonly",
  "sealed",
  "virtual",
])

/** The mark error-cap's `syncDocs` writes at the end of an `@error` line. */
const ERROR_MARK = /\s*\[error-cap:[^\]]*\]\s*$/u

/**
 * @param {string} text - prose from a doc comment.
 * @returns {string} the prose with `{@link X}` written as `X` (or its own text), lines joined within a paragraph,
 *   and fenced code kept as it is.
 */
export function getProse(text) {
  const linked = text.replace(/\{@link(?:code|plain)?\s([^}]*)\}/gu, (_, inner) => {
    const [target, label] = String(inner).split("|")
    return String(label ?? target).trim()
  })
  const parts = linked.split(/(```[\s\S]*?```)/u)
  return parts
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .split(/\n\s*\n/u)
            .map((paragraph) => paragraph.replace(/\s*\n\s*/gu, " ").trim())
            .filter((paragraph) => paragraph !== "")
            .join("\n\n"),
    )
    .filter((part) => part !== "")
    .join("\n\n")
}

/**
 * @param {string} text - a block written as a bulleted list, such as `@legalConsiderations`.
 * @returns {string} one line per bullet (`- ...`), a bullet's wrapped lines joined, links written as in {@link getProse}.
 */
function getBullets(text) {
  /** @type {string[]} */
  const items = []
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (trimmed === "") continue
    if (trimmed.startsWith("- ") || items.length === 0) items.push(trimmed)
    else items[items.length - 1] += ` ${trimmed}`
  }
  return items.map((item) => getProse(item)).join("\n")
}

/**
 * @param {string} body - an `@example` block.
 * @returns {{ title?: string, language?: string, code: string }} the example's code, from its first fence when it
 *   has one, else the whole block; the text before the fence is its title.
 */
function getExampleOf(body) {
  const fence = /```([\w-]*)\n([\s\S]*?)\n?```/u.exec(body)
  if (fence === null) return { code: body.trim() }
  const title = getProse(body.slice(0, fence.index))
  return {
    ...(title === "" ? {} : { title }),
    ...(fence[1] === "" ? {} : { language: fence[1] }),
    code: String(fence[2]),
  }
}

/**
 * @typedef {object} DocText
 * @property {string} summary - the text before the first block tag.
 * @property {string} [remarks]
 * @property {{ name: string, text: string }[]} params
 * @property {string} [returns]
 * @property {{ title?: string, language?: string, code: string }[]} examples
 * @property {{ code: string, message: string }[]} errors - each `@error` code with the message on its line.
 * @property {string} [defaultValue]
 * @property {string} [deprecated]
 * @property {string} [legalConsiderations] - the `@legalConsiderations` block, one line per bullet.
 * @property {string} [tradeoffs] - the `@tradeoffs` block, one line per bullet.
 * @property {string[]} see
 * @property {string[]} throws
 */

/**
 * Reads a TSDoc comment by its block tags. Tags inside fenced code are code, not tags.
 * @param {string | undefined} comment - the comment as the API model holds it, `/** ... *\/`.
 * @returns {DocText}
 */
/**
 * @param {string} rest - a tag's text after its name or code.
 * @returns {string} that text without the one optional `-` that sets it apart from the name.
 */
function getAfterDash(rest) {
  const start = rest.trimStart()
  return start.startsWith("-") ? start.slice(1) : start
}

export function parseDocComment(comment) {
  // Windows and old Mac line endings read as Unix ones, so a tag at a line's start is still a tag.
  const body = String(comment ?? "")
    .replace(/\r\n?/gu, "\n")
    .replace(/^\s*\/\*\*/u, "")
    .replace(/\*\/\s*$/u, "")
  /** @type {{ tag: string, lines: string[] }[]} */
  const blocks = [{ tag: "", lines: [] }]
  let fenced = false
  for (const raw of body.split("\n")) {
    const line = raw.replace(/^\s*\* ?/u, "").replace(/^\s*\*$/u, "")
    // Stryker disable next-line Regex: equivalent: `.*` already runs to the end of a line that holds no newline
    const tag = fenced ? null : /^@(\w+)\b ?(.*)$/u.exec(line.trimStart())
    if (tag === null) {
      ;/** @type {{ lines: string[] }} */ (blocks.at(-1)).lines.push(line)
    } else {
      blocks.push({ tag: String(tag[1]), lines: [String(tag[2])] })
    }
    if (/^\s*```/u.test(line)) fenced = !fenced
  }
  /** @type {DocText} */
  // Stryker disable next-line StringLiteral: equivalent: the first block is always the summary's, so it is always set
  const doc = { summary: "", params: [], examples: [], errors: [], see: [], throws: [] }
  for (const { tag, lines } of blocks) {
    const text = lines.join("\n")
    if (tag === "") doc.summary = getProse(text)
    else if (tag === "param") {
      const param = /^\s*([\w$.[\]]+)/u.exec(text)
      if (param !== null)
        doc.params.push({
          name: String(param[1]),
          text: getProse(getAfterDash(text.slice(param[0].length))),
        })
    } else if (tag === "error") {
      const error = /\s*(\S+)/u.exec(text)
      if (error !== null)
        doc.errors.push({
          code: String(error[1]),
          message: getProse(getAfterDash(text.slice(error[0].length)).replace(ERROR_MARK, "")),
        })
    } else if (tag === "example") doc.examples.push(getExampleOf(text))
    else if (tag === "returns") doc.returns = getProse(text)
    else if (tag === "remarks") doc.remarks = getProse(text)
    else if (tag === "defaultValue") doc.defaultValue = getProse(text)
    else if (tag === "deprecated") doc.deprecated = getProse(text)
    else if (tag === "legalConsiderations") doc.legalConsiderations = getBullets(text)
    else if (tag === "tradeoffs") doc.tradeoffs = getBullets(text)
    else if (tag === "see") doc.see.push(getProse(text))
    else if (tag === "throws") doc.throws.push(getProse(text))
    else if (!MODIFIERS.has(tag)) {
      // An unknown tag is kept as remarks text, so nothing an author wrote is lost.
      doc.remarks = [doc.remarks, getProse(`@${tag} ${text}`)].filter(Boolean).join("\n\n")
    }
  }
  return doc
}

/**
 * @param {DocText} doc
 * @returns {Record<string, unknown>} the doc text without empty parts, so the manifest stays small.
 */
function getCompact(doc) {
  // Every part is a string or a list, so a part is empty when its length is 0.
  return Object.fromEntries(Object.entries(doc).filter(([, value]) => value.length > 0))
}

/**
 * @param {any} member - an API Extractor model member.
 * @returns {Record<string, unknown>} one export or member as the manifest lists it.
 */
function getDescribed(member, withParameters = false) {
  const doc = getCompact(parseDocComment(member.docComment))
  return {
    name: String(member.name),
    kind: String(member.kind),
    signature: getSignatureOf(member),
    ...(member.isOptional === true ? { optional: true } : {}),
    ...doc,
    // A reader of one export sees the notice with its legal text, wherever the manifest is read from.
    ...(doc.legalConsiderations === undefined ? {} : { legalNotice: LEGAL_NOTICE }),
    ...(withParameters && Array.isArray(member.parameters)
      ? {
          parameters: member.parameters.map((/** @type {any} */ p) => ({
            parameterName: String(p.parameterName),
          })),
        }
      : {}),
  }
}

/**
 * Whether a model member is a namespace re-export, `export * as name from "..."`. API Extractor gives one no release
 * tag and an empty doc comment, whatever its source says, yet the package ships its public members under that name.
 * @param {any} member - an API Extractor model member.
 * @returns {boolean}
 */
function getIsNamespaceReexport(member) {
  return member.kind === "Namespace" && member.releaseTag === "None"
}

/**
 * @param {any} member - an API Extractor model member.
 * @returns {boolean} whether the package ships it: a public or beta export, or a namespace re-export.
 */
function getIsShipped(member) {
  return ["Public", "Beta"].includes(member.releaseTag) || getIsNamespaceReexport(member)
}

/**
 * @param {string} cwd - the package.
 * @param {any} member - a namespace re-export from the model.
 * @returns {string} the doc comment right above its `export * as` line in the source file the model names, or "" when
 *   there is none or the file is outside the package or cannot be read.
 */
function getReexportComment(cwd, member) {
  const file = String(member.fileUrlPath)
  if (!getInsidePackage(file)) return ""
  let text
  try {
    text = readFileSync(path.join(cwd, file))
  } catch {
    // No such file, or not one this process may read: the namespace has no summary, which DocComments reports.
  }
  const pattern = new RegExp(
    String.raw`(\/\*\*(?:[^*]|\*(?!\/))*\*\/)\s*export\s+\*\s+as\s+${escapeRegExp(String(member.name))}\s+from\b`,
  )
  return pattern.exec(String(text))?.[1] ?? ""
}

/**
 * @param {any} member - a shipped model member.
 * @param {object} how - how to list it.
 * @param {string} how.cwd - the package, to read a namespace re-export's comment from its source.
 * @param {boolean} how.withParameters - whether to add each function's parameter names.
 * @param {string} [how.name] - the name it ships under, from the rollup's top-level exports; by default the model's
 *   own name, which a namespace's members keep, since the rollup declares them inside the namespace.
 * @returns {Record<string, unknown>} the member as the manifest lists one export. A namespace re-export lists its own
 *   shipped members the same way, each with its parameters; an interface or class lists its members.
 */
function getExported(member, { cwd, withParameters, name = String(member.name) }) {
  const namespace = getIsNamespaceReexport(member)
  const docComment =
    namespace && !member.docComment
      ? getReexportComment(cwd, { ...member, name })
      : member.docComment
  const inner = Array.isArray(member.members) ? member.members : []
  const listed = namespace
    ? inner.filter(getIsShipped).map((each) => getExported(each, { cwd, withParameters }))
    : inner.map((/** @type {any} */ each) => getDescribed(each))
  return {
    ...getDescribed({ ...member, name, docComment }, withParameters),
    ...(member.releaseTag === "Beta" ? { tag: "beta" } : {}),
    ...(member.fileUrlPath ? { source: String(member.fileUrlPath) } : {}),
    ...(listed.length > 0 ? { members: listed } : {}),
  }
}

/**
 * @param {string} file
 * @returns {any} the parsed JSON, or undefined when the file is not there or does not parse.
 */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file).toString())
  } catch {
    // No file, or no JSON in it: the caller reads undefined.
  }
  return undefined
}

/** The most levels of conditions read inside one `exports` target. Deeper nesting names no path. */
const MAX_CONDITION_DEPTH = 32

/**
 * @param {unknown} target - an `exports` value: a path, or conditions that lead to paths.
 * @param {number} [depth] - how many levels of conditions lie above `target`.
 * @returns {string | undefined} the first path it names, conditions in their written order; none past
 *   {@link MAX_CONDITION_DEPTH} levels, so a hostile `package.json` cannot exhaust the stack.
 */
function getFirstTarget(target, depth = 0) {
  if (typeof target === "string") return target
  if (depth >= MAX_CONDITION_DEPTH) return undefined
  // `Object()` makes null and any other value that is no object into an empty object, which names no path.
  for (const value of Object.values(Object(target))) {
    const found = getFirstTarget(value, depth + 1)
    if (found !== undefined && !/\.d\.[cm]?ts$/u.test(found)) return found
  }
  return undefined
}

/**
 * @param {{ entries: { specifier: string, exports: Record<string, any>[] }[] } | undefined} manifest - a built manifest.
 * @returns {{ entry: { specifier: string, exports: Record<string, any>[] }, item: Record<string, any> }[]} each export
 *   once, under the first entry that exports it, in the order the entries and exports come. With no source file in
 *   the model, the entry stands in, so two same-named exports of different entries are not taken as one.
 */
export function getUniqueExports(manifest) {
  const seen = new Set()
  return (manifest?.entries ?? []).flatMap((entry) =>
    entry.exports
      .filter((item) => {
        const key = `${item.source === undefined ? String(entry.specifier) : String(item.source)}#${String(item.name)}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map((item) => ({ entry, item })),
  )
}

/**
 * @param {string} cwd - the package.
 * @param {any} pkg - its parsed `package.json`.
 * @param {{ parameters?: boolean, preferCurrent?: boolean }} [options] - `parameters` adds each function's parameter
 *   names from the model, for the `DocComments` check; the shipped manifest leaves them out. `preferCurrent` reads each
 *   target's `current.api.json`, which ApiContract rewrites from the build on every run, before its committed
 *   baseline: a check of the comments must see the source as it is, while the shipped manifest stays on the baseline.
 * @returns {{ problems: string[], manifest?: object }} the manifest, or why it cannot be written.
 */
export function buildManifest(cwd, pkg, options = {}) {
  const aliases = pkg["internal-package-contract"]?.apiTargets
  const surface = readJson(path.join(cwd, "docs", "surface.json"))?.entries ?? {}
  // Only exports that are code have an API: a JSON schema, a stylesheet or the manifest itself has none, and the
  // browsable object is the documentation, not part of it.
  const subpaths = Object.keys(pkg.exports ?? {}).filter(
    (key) =>
      key.startsWith(".") &&
      !key.includes("*") &&
      key !== "./documentation" &&
      /\.[cm]?js$/u.test(String(getFirstTarget(pkg.exports[key]))),
  )
  /** @type {string[]} */
  const problems = []
  const entries = []
  for (const subpath of subpaths) {
    const folder = getBaselineFolder(subpath, aliases)
    const dir = path.join(cwd, ".repo-contract", "api-contract", folder)
    const current = path.join(dir, "current.api.json")
    // A current file ApiContract left unreadable is reported, never passed over for an older baseline.
    if (options.preferCurrent === true && existsSync(current) && readJson(current) === undefined) {
      problems.push(
        `${MANIFEST_EXPORT}: the API model for "${subpath}" (.repo-contract/api-contract/${folder}/current.api.json) is not JSON. Run ApiContract again.`,
      )
      continue
    }
    const fromCurrent = options.preferCurrent === true ? readJson(current) : undefined
    const model = fromCurrent ?? readJson(path.join(dir, "baseline.api.json"))
    if (model === undefined) {
      problems.push(
        `${MANIFEST_EXPORT}: no API baseline for "${subpath}" (.repo-contract/api-contract/${folder}/baseline.api.json). Run \`npx internal-package-contract update-baseline\` first.`,
      )
      continue
    }
    /** @type {any[]} */
    const shipped = Object.values(model.members?.[0]?.members ?? {}).filter(getIsShipped)
    // The model keeps a renamed local's name (`Cache_2`); the rollup beside it says what it ships as (`Cache`).
    const named = getPublicNames(cwd, {
      folder,
      which: fromCurrent === undefined ? "baseline" : "current",
      members: shipped,
    })
    if (named.problems.length > 0) {
      problems.push(...named.problems.map((problem) => `${MANIFEST_EXPORT}: ${problem}`))
      continue
    }
    entries.push({
      specifier: subpath === "." ? String(pkg.name) : `${String(pkg.name)}/${subpath.slice(2)}`,
      ...(surface[subpath]?.purpose ? { purpose: String(surface[subpath].purpose) } : {}),
      exports: shipped.map((member) =>
        getExported(member, {
          cwd,
          withParameters: options.parameters === true,
          name: named.names.get(String(member.name)),
        }),
      ),
    })
  }
  if (problems.length > 0) return { problems }
  return {
    problems,
    manifest: {
      schemaVersion: MANIFEST_VERSION,
      name: String(pkg.name),
      version: String(pkg.version),
      entries,
    },
  }
}

/**
 * Whether an `exports` target, with its leading `./` dropped, is a file inside the package. Node refuses a target that
 * leaves the package or reaches into `node_modules`, so `generate` never writes to one.
 * @param {string} file - the target without its leading `./`.
 * @returns {boolean}
 */
export function getInsidePackage(file) {
  if (file === "" || file.startsWith("/") || /^[A-Za-z]:/u.test(file)) return false
  return !file.split(/[\\/]/u).some((segment) => segment === ".." || segment === "node_modules")
}

/**
 * @param {any} pkg - a parsed `package.json`.
 * @returns {string | undefined} where the package ships its manifest, relative to its root; undefined when it does
 *   not export one.
 */
export function getManifestTarget(pkg) {
  const target = pkg?.exports?.[MANIFEST_EXPORT]
  const file = typeof target === "string" ? target : target?.default
  return typeof file === "string" ? file.replace(/^\.\//u, "") : undefined
}
