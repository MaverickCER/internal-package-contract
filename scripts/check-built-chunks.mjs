// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `BuiltChunks` check (see checks/built-chunks.ts). Prints one JSON envelope listing every
// function and class that one app would load from more than one built file; the policy decides the verdict.
//
// A bundler that builds entries in separate passes, or builds CommonJS without code splitting, copies each shared
// helper into every entry. An app that loads two entries then carries the helper twice, and a class defined twice is
// two classes, so `instanceof` fails across them. The script reads the package's `exports` (or `main` when there are
// none) and lists every set of conditions that leads to a file, `types` aside. For each set it resolves every export
// as Node does: keys in order, the first one that is `default` or in the set and resolves wins, and in an array the
// first entry that resolves wins. It then follows the relative imports of the files it reaches (static, dynamic,
// re-exports and `require`), never leaving the package. Subpath patterns, `./package.json` and files that are not
// code are not read. A bundler turns several conditions on at once (`browser`, `production` and `import`, say), so the
// sets judged are every combination of the condition names the exports use, `import` and `require` never together;
// with more than MAX_NAMES names, only the lists of conditions that lead to a file are judged. A repeated function is
// reported once, under the smallest set that shows it. Within those files a top-level function or class of more than MIN_LENGTH characters, its name
// left out (a bundler renames a clashing copy), that two files define is a finding.
//
// `.repo-contract/built-chunks.json` may name groups of exports that are built in their own pass, such as a
// command-line tool: `{ "apart": [["./docs", "./cli"]] }`. Each group is judged on its own, and the remaining exports
// together. It may also record a copy that sits inside a bundled dependency, which only that dependency's maintainers
// can remove: `{ "upstream": [{ "name", "dependency", "reason", "link"?, "review": "YYYY-MM-DD" }] }`. The script
// checks each record's shape and hands the records to the policy, which matches them to findings by name and judges
// the review day. Conditions nested deeper than MAX_DEPTH levels are not read.
//
// BUNDLER_HELPERS are the helpers rollup and esbuild write into every chunk that needs them, by design, so no
// configuration removes their copies. A repeated definition under one of those names is skipped and counted, not
// reported. A package function given one of these names is skipped too; the names are the bundlers' own and a
// package rarely reuses them, so the check accepts that trade.

import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const MIN_LENGTH = 200
/** Helpers a bundler writes once per chunk: rollup's CommonJS interop, then esbuild's (and tsup's) module shims. */
const BUNDLER_HELPERS = new Set([
  "_interopNamespace",
  "_interopNamespaceDefault",
  "_interopNamespaceDefaultOnly",
  "_interopDefault",
  "_interopDefaultCompat",
  "__toESM",
  "__toCommonJS",
  "__copyProps",
  "__export",
  "__reExport",
  "__commonJS",
  "__esm",
])
const RECORD_KEYS = new Set(["name", "dependency", "reason", "link", "review"])
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_DEPTH = 32
const MAX_NAMES = 12
const CONFIG = ".repo-contract/built-chunks.json"
const CODE = /\.(?:c|m)?js$/
const SHAPE = `${CONFIG} must be { "apart": [[export, ...], ...], "upstream": [record, ...] }, each export a subpath such as "./cli"; both keys are optional.`
// One `\s*` per gap, so a long run of whitespace is read once, never split between two quantifiers.
const IMPORT = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)["'](\.{1,2}\/[^"']+)["']/g
const DEFINITION =
  /^(?:export )?(?:(?:async )?function\*? ?([A-Za-z0-9_$]+)\(|class ([A-Za-z0-9_$]+)\b|(?:var|let|const) ([A-Za-z0-9_$]+) = class\b)/dgm

const ROOT = process.cwd()
const getPosix = (file) => path.relative(ROOT, file).split(path.sep).join("/")
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function readJson(file) {
  try {
    return { value: JSON.parse(readFileSync(file, "utf8")) }
  } catch {
    return undefined
  }
}

/** The package's exports as a map from subpath to target. */
function getSubpaths(manifest) {
  const exported = manifest.exports
  if (exported === undefined || exported === null) {
    return typeof manifest.main === "string" ? { ".": manifest.main } : {}
  }
  if (typeof exported !== "object" || Array.isArray(exported)) return { ".": exported }
  const keys = Object.keys(exported)
  return keys.length > 0 && keys.every((key) => key.startsWith(".")) ? exported : { ".": exported }
}

/** Adds to `lists` every list of conditions, `default` left out, that leads `value` to a file of code, and to
 * `names` every condition name met on the way. */
function getConditionLists(value, trail, lists, names) {
  if (trail.length > MAX_DEPTH) return
  if (typeof value === "string") {
    if (CODE.test(value)) lists.add(JSON.stringify(trail.filter((key) => key !== "default")))
    return
  }
  if (Array.isArray(value)) {
    for (const inner of value) getConditionLists(inner, trail, lists, names)
    return
  }
  if (value === null || typeof value !== "object") return
  for (const [key, inner] of Object.entries(value)) {
    if (key === "types") continue
    if (key !== "default") names.add(key)
    getConditionLists(inner, [...trail, key], lists, names)
  }
}

/** The sets of conditions to judge, smallest first. */
function getConditionSets(code) {
  const lists = new Set()
  const names = new Set()
  for (const [, value] of code) getConditionLists(value, [], lists, names)
  const sorted = [...names].sort(compare)
  const sets =
    sorted.length > MAX_NAMES
      ? [
          ...new Set(
            [...lists].map((list) => JSON.stringify([...new Set(JSON.parse(list))].sort(compare))),
          ),
        ].map((list) => JSON.parse(list))
      : Array.from({ length: 2 ** sorted.length }, (_, mask) =>
          sorted.filter((_, bit) => (mask >> bit) & 1),
        ).filter((set) => !(set.includes("import") && set.includes("require")))
  return sets.sort((a, b) => a.length - b.length || compare(a.join(","), b.join(",")))
}

/** The file `value` resolves to under `conditions`, as Node picks it: `null` when a null target blocks the
 * export (later conditions then do not apply), undefined when nothing matches. */
function resolve(value, conditions, depth) {
  if (depth > MAX_DEPTH) return undefined
  if (typeof value === "string" || value === null) return value
  if (Array.isArray(value)) {
    for (const inner of value) {
      const found = resolve(inner, conditions, depth)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof value !== "object") return undefined
  for (const [key, inner] of Object.entries(value)) {
    if (key !== "default" && !conditions.has(key)) continue
    const found = resolve(inner, conditions, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

/** The groups the configuration names, and what is wrong with it. */
function readGroups(exported) {
  const file = path.join(ROOT, CONFIG)
  if (!existsSync(file)) return { groups: [], upstream: [], errors: [] }
  const read = readJson(file)
  if (read === undefined)
    return { groups: [], upstream: [], errors: [`${CONFIG} is not JSON. Fix its syntax.`] }
  const config = read.value
  const valid =
    config !== null &&
    typeof config === "object" &&
    !Array.isArray(config) &&
    Object.keys(config).every((key) => key === "apart" || key === "upstream") &&
    (config.apart === undefined ||
      (Array.isArray(config.apart) &&
        config.apart.every(
          (group) =>
            Array.isArray(group) &&
            group.length > 0 &&
            group.every((entry) => typeof entry === "string" && entry.startsWith(".")),
        ))) &&
    (config.upstream === undefined || Array.isArray(config.upstream))
  if (!valid) return { groups: [], upstream: [], errors: [SHAPE] }
  const errors = readUpstream(config.upstream ?? [])
  const apart = config.apart ?? []
  const seen = new Set()
  for (const entry of apart.flat()) {
    if (!Object.hasOwn(exported, entry))
      errors.push(
        `${CONFIG} names "${entry}", which package.json does not export. Fix the name or remove it.`,
      )
    else if (seen.has(entry))
      errors.push(`${CONFIG} names "${entry}" in more than one group. Keep it in one.`)
    seen.add(entry)
  }
  return { groups: apart, upstream: errors.length > 0 ? [] : (config.upstream ?? []), errors }
}

/** What is wrong with each `upstream` record's shape; the review day itself is judged by the policy. */
function readUpstream(records) {
  const errors = []
  records.forEach((record, index) => {
    const at = `${CONFIG} upstream[${String(index)}]`
    if (record === null || typeof record !== "object" || Array.isArray(record)) {
      errors.push(
        `${at} must be an object with "name", "dependency", "reason" and "review". Write it with those four fields.`,
      )
      return
    }
    const unknown = Object.keys(record).filter((key) => !RECORD_KEYS.has(key))
    if (unknown.length > 0) {
      errors.push(
        `${at} has ${unknown.map((key) => JSON.stringify(key)).join(", ")}, which a record does not take. Keep only "name", "dependency", "reason", "link" and "review".`,
      )
    }
    for (const field of ["name", "dependency", "reason"]) {
      if (typeof record[field] !== "string" || record[field].trim() === "") {
        errors.push(`${at}.${field} must be a non-empty string. Write a value for it.`)
      }
    }
    if (
      record.link !== undefined &&
      (typeof record.link !== "string" || record.link.trim() === "")
    ) {
      errors.push(
        `${at}.link, when given, must be a non-empty string: the upstream issue or source. Write the link or remove the field.`,
      )
    }
    if (typeof record.review !== "string" || !DAY.test(record.review)) {
      errors.push(
        `${at}.review must be the day to look at it again, written YYYY-MM-DD. Set it to that date.`,
      )
    }
  })
  return errors
}

const TEXTS = new Map()
function getText(file) {
  // A folder is not read: Node loads no folder through a relative path in an ES module, and a bundler's
  // index lookup is not what this check judges.
  if (!TEXTS.has(file)) {
    const isFile = statSync(file, { throwIfNoEntry: false })?.isFile() === true
    TEXTS.set(file, isFile ? readFileSync(file, "utf8") : undefined)
  }
  return TEXTS.get(file)
}

/** Every file of the package that `starts` load, themselves included. */
function getClosure(starts) {
  const seen = new Set()
  const todo = [...starts]
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (seen.has(file) || getPosix(file).startsWith("../")) continue
    const code = getText(file)
    if (code === undefined) continue
    seen.add(file)
    for (const match of code.matchAll(IMPORT)) todo.push(path.join(path.dirname(file), match[1]))
  }
  return seen
}

const DEFINITIONS_OF = new Map()
/** The top-level functions and classes of `file` long enough to count, by their text without the name. */
function getDefinitions(file) {
  if (DEFINITIONS_OF.has(file)) return DEFINITIONS_OF.get(file)
  const code = getText(file)
  const found = []
  for (const match of code.matchAll(DEFINITION)) {
    const group = [1, 2, 3].find((index) => match[index] !== undefined)
    const name = match[group]
    // Cut the name where it sits: it may also appear earlier in the declaration (`a` in `async function a`).
    const [nameStart, nameEnd] = match.indices[group]
    const rest = code.slice(match.index)
    const end = /^\};?$/m.exec(rest)
    const whole = end === null ? rest : rest.slice(0, end.index + end[0].length)
    const skipped = whole.startsWith("export ") ? "export ".length : 0
    const body = whole.slice(skipped)
    if (body.length <= MIN_LENGTH) continue
    const at = nameStart - match.index - skipped
    found.push({ name, key: body.slice(0, at) + body.slice(at + nameEnd - nameStart) })
  }
  DEFINITIONS_OF.set(file, found)
  return found
}

function getRepeated(files, conditions) {
  const where = new Map()
  for (const file of [...files].sort(compare)) {
    for (const { name, key } of getDefinitions(file)) {
      const entry = where.get(key) ?? { name, files: new Set() }
      entry.files.add(getPosix(file))
      where.set(key, entry)
    }
  }
  return [...where.values()]
    .filter((entry) => entry.files.size > 1)
    .map((entry) => ({ conditions, name: entry.name, files: [...entry.files].sort(compare) }))
}

/** @returns {boolean} whether a finding is a helper the bundler writes into each chunk. */
const getIsBundlerHelper = (finding) => BUNDLER_HELPERS.has(finding.name)

function report() {
  const read = existsSync(path.join(ROOT, "package.json"))
    ? readJson(path.join(ROOT, "package.json"))
    : undefined
  const unreadable = read === undefined && existsSync(path.join(ROOT, "package.json"))
  const manifest =
    read !== undefined && read.value !== null && typeof read.value === "object" ? read.value : {}
  const exported = getSubpaths(manifest)
  const { groups, upstream, errors } = readGroups(exported)
  if (unreadable)
    errors.unshift("package.json is not JSON, so its exports cannot be read. Fix its syntax.")
  const code = Object.entries(exported).filter(
    ([key]) => !key.includes("*") && key !== "./package.json",
  )
  const apart = new Set(groups.flat())
  const judged = [code.filter(([key]) => !apart.has(key)).map(([key]) => key), ...groups]
  const findings = new Map()
  const seenStarts = new Set()
  let sets = 0
  const missing = new Set()
  for (const conditions of getConditionSets(code)) {
    const active = new Set(conditions)
    let built = false
    for (const group of judged) {
      const starts = group
        .map((key) => resolve(exported[key], active, 0))
        .filter((target) => typeof target === "string" && CODE.test(target))
        .map((target) => path.join(ROOT, target))
      // A start that is not there yet means the build has not run (or dropped an entry): reported, never passed.
      for (const start of starts) if (getText(start) === undefined) missing.add(getPosix(start))
      const files = getClosure(starts)
      if (files.size === 0) continue
      built = true
      const key = [...files].sort(compare).join("\n")
      if (errors.length > 0 || seenStarts.has(key)) continue
      seenStarts.add(key)
      for (const finding of getRepeated(files, conditions)) {
        const id = `${finding.name}\n${finding.files.join("\n")}`
        if (!findings.has(id)) findings.set(id, finding)
      }
    }
    if (built) sets += 1
  }
  const all = [...findings.values()]
  const listed = all.filter((finding) => !getIsBundlerHelper(finding))
  listed.sort(
    (a, b) => compare(a.conditions.join(","), b.conditions.join(",")) || compare(a.name, b.name),
  )
  const helpers = all.filter(getIsBundlerHelper)
  return {
    ok: true,
    built: sets > 0,
    errors,
    sets,
    findings: listed,
    helpers: {
      copies: helpers.reduce((sum, finding) => sum + finding.files.length, 0),
      names: [...new Set(helpers.map((finding) => finding.name))].sort(compare),
    },
    upstream,
    missing: [...missing].sort(compare),
  }
}

process.stdout.write(JSON.stringify(report()))
