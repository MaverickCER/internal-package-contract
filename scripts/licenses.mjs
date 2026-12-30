// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What the `Licenses` check reads: the license of every production dependency, judged against the package's
// `.licensee.json`, or against OSI approval alone when it has none. The rules are licensee 13's (its index.js,
// `resultForPackage`), with the same data: the SPDX parser and matcher, the OSI list, the Blue Oak Council ratings and
// the crowdsourced corrections. So a `.licensee.json` keeps its meaning. What differs is how the dependencies are
// found: licensee loads the installed tree with @npmcli/arborist, whose npm toolchain brings tar 7 into every package
// that installs this one. Here the set comes from package-lock.json (lockfile v2 or v3), which records every installed
// package and whether only development needs it, and each package's own package.json gives its license metadata.
//
//   node licenses.mjs   print { ok, source, evaluated, unapproved } for the cwd

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import semver from "semver"
import { getIsEntryPoint } from "./entry-point.mjs"

// Loaded as licensee loads them: CommonJS, and two are JSON files, which an ESM import cannot take without an import
// attribute.
const REQUIRE = createRequire(import.meta.url)
/** @type {{ name: string, licenses: { id: string }[] }[]} */
const BLUE_OAK_LIST = REQUIRE("@blueoak/list")
/** @type {(manifest: Record<string, unknown>) => string | undefined} */
const CORRECT_LICENSE_METADATA = REQUIRE("correct-license-metadata")
/** @type {{ name: string, version: string, license: string }[]} */
const NPM_LICENSE_CORRECTIONS = REQUIRE("npm-license-corrections")
/** @type {string[]} */
const OSI = REQUIRE("spdx-osi")
/** @type {(expression: string) => Record<string, unknown>} */
const PARSE = REQUIRE("spdx-expression-parse")
/** @type {(expression: unknown, allowed: unknown[]) => boolean} */
const SPDX_ALLOWED = REQUIRE("spdx-whitelisted")

/**
 * @typedef {{ prefix?: unknown, scope?: unknown, author?: unknown }} IgnoreRule
 * @typedef {{ licenses: { spdx?: string[], blueOak?: string, osi?: boolean }, packages?: Record<string, string>,
 *   corrections?: boolean, ignore?: IgnoreRule[] }} Configuration - a `.licensee.json`.
 * @typedef {{ name: string, version: string, license: unknown }} Unapproved
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const getIsObject = (value) => typeof value === "object" && value !== null

/**
 * @param {string} cwd - the package's root.
 * @returns {{ source: ".licensee.json" | "--osi", configuration: unknown }} the policy the check applies: the
 *   package's `.licensee.json`, or licensee's `--osi` when there is none.
 * @throws {Error} when `.licensee.json` is not JSON.
 */
export function getLicensePolicy(cwd) {
  const file = path.join(cwd, ".licensee.json")
  if (!existsSync(file))
    return {
      source: "--osi",
      configuration: { licenses: { osi: true }, packages: {}, corrections: false },
    }
  try {
    return { source: ".licensee.json", configuration: JSON.parse(String(readFileSync(file))) }
  } catch {
    throw new Error(".licensee.json is not JSON. Fix it, then run the contract again.")
  }
}

/**
 * @param {unknown} configuration
 * @returns {Configuration} the configuration, once it is one licensee accepts.
 * @throws {Error} naming what to fix, as licensee's "Invalid configuration" does not.
 */
function getValidated(configuration) {
  if (!getIsObject(configuration) || !getIsObject(configuration.licenses))
    throw new Error(
      '.licensee.json needs a "licenses" object. Add one, such as { "licenses": { "osi": true } }.',
    )
  const { blueOak } = configuration.licenses
  if (
    blueOak !== undefined &&
    !BLUE_OAK_LIST.some(({ name }) => name.toLowerCase() === String(blueOak).toLowerCase())
  )
    throw new Error(
      `.licensee.json names the Blue Oak rating "${String(blueOak)}", which does not exist. Use one of ${BLUE_OAK_LIST.map(({ name }) => name).join(", ")}.`,
    )
  const { packages } = configuration
  if (
    packages !== undefined &&
    (!getIsObject(packages) || !Object.values(packages).every((range) => typeof range === "string"))
  )
    throw new Error(
      '.licensee.json: "packages" must map each package name to a version range. Fix it.',
    )
  return /** @type {Configuration} */ (configuration)
}

/** @param {string} rating @returns {string[]} the ids of every Blue Oak rating up to and including `rating`. */
function getBlueOakIds(rating) {
  const last = BLUE_OAK_LIST.findIndex(({ name }) => name.toLowerCase() === rating.toLowerCase())
  return BLUE_OAK_LIST.slice(0, last + 1).flatMap(({ licenses }) => licenses.map(({ id }) => id))
}

/** @param {Configuration["licenses"]} licenses @returns {unknown[]} the parsed allowlist, as licensee builds it. */
function getAllowlist(licenses) {
  const ids = new Set(licenses.spdx)
  if (licenses.blueOak) for (const id of getBlueOakIds(licenses.blueOak)) ids.add(id)
  if (licenses.osi) for (const id of OSI) ids.add(id)
  const parsed = []
  for (const id of ids) {
    try {
      const expression = PARSE(id)
      // An allowlist entry must be one license; licensee drops an expression with AND or OR.
      if (!("conjunction" in expression)) parsed.push(expression)
    } catch {
      // Not SPDX, as some Blue Oak ids are not: licensee drops it.
    }
  }
  return parsed
}

/** @param {unknown} person @param {string} text @returns {boolean} whether an author field contains `text`. */
function getPersonMatches(person, text) {
  const getContains = (/** @type {unknown} */ value) =>
    typeof value === "string" && value.toLowerCase().includes(text.toLowerCase())
  if (typeof person === "string") return getContains(person)
  return (
    getIsObject(person) &&
    (getContains(person.name) || getContains(person.email) || getContains(person.url))
  )
}

/**
 * @param {Record<string, unknown>} manifest - an installed package.json.
 * @param {Configuration} configuration
 * @param {unknown[]} allowed - the parsed allowlist.
 * @returns {{ approved: boolean, license: unknown }} licensee's verdict on one package.
 */
function getVerdict(manifest, configuration, allowed) {
  const name = String(manifest.name)
  const version = String(manifest.version)
  let license = manifest.license
  if (configuration.corrections) {
    const manual = NPM_LICENSE_CORRECTIONS.find(
      (entry) => entry.name === name && entry.version === version,
    )
    if (manual) license = manual.license
    const automatic = CORRECT_LICENSE_METADATA(manifest)
    if (automatic) license = automatic
  }
  const ignored = configuration.ignore?.some(
    (rule) =>
      getIsObject(rule) &&
      ((typeof rule.prefix === "string" &&
        rule.prefix !== "" &&
        name.toLowerCase().startsWith(rule.prefix.toLowerCase())) ||
        (typeof rule.scope === "string" &&
          rule.scope !== "" &&
          name.toLowerCase().startsWith(`@${rule.scope}/`.toLowerCase())) ||
        (typeof rule.author === "string" &&
          rule.author !== "" &&
          getPersonMatches(manifest.author, rule.author))),
  )
  if (ignored) return { approved: true, license }
  const listed = Object.entries(configuration.packages ?? {}).some(
    ([listedName, range]) => listedName === name && semver.satisfies(version, range) === true,
  )
  if (listed) return { approved: true, license }
  let parsed
  try {
    parsed = PARSE(/** @type {string} */ (license))
  } catch {
    // Not an SPDX expression, or no text at all: a missing license, or the object old packages declare.
    return { approved: false, license }
  }
  return { approved: SPDX_ALLOWED(parsed, allowed), license }
}

/**
 * @param {string} cwd - the package's root.
 * @param {unknown} configuration - a `.licensee.json`, or the `--osi` policy `getLicensePolicy` gives.
 * @returns {{ evaluated: number, unapproved: Unapproved[] }} how many production packages were judged (one per name
 *   and version), and those not approved, sorted by name.
 * @throws {Error} naming what to fix, when the configuration or the lockfile cannot be used.
 */
export function evaluateLicenses(cwd, configuration) {
  const lockfile = path.join(cwd, "package-lock.json")
  if (!existsSync(lockfile))
    throw new Error(
      "The package has no package-lock.json, so the check cannot list its dependencies. Run `npm install`, commit package-lock.json, then run the contract again.",
    )
  const lock = JSON.parse(String(readFileSync(lockfile)))
  if (
    !(typeof lock.lockfileVersion === "number" && lock.lockfileVersion >= 2) ||
    !getIsObject(lock.packages)
  )
    throw new Error(
      `package-lock.json has lockfileVersion ${String(lock.lockfileVersion)}, which does not list each installed package. Run \`npm install\` with npm 7 or later to write a v3 lockfile, then run the contract again.`,
    )
  const policy = getValidated(configuration)
  const allowed = getAllowlist(policy.licenses)
  if (allowed.length === 0 && Object.keys(policy.packages ?? {}).length === 0)
    throw new Error(
      '.licensee.json allows no license and no package. Add licenses (such as "osi": true) or packages.',
    )
  /** @type {Map<string, Unapproved | null>} */
  const seen = new Map()
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (key === "" || !getIsObject(entry) || entry.link === true || entry.dev === true) continue
    const manifestFile = path.join(cwd, key, "package.json")
    // Not installed here, such as an optional binary for another platform: the installed tree does not hold it.
    if (!existsSync(manifestFile)) continue
    const manifest = JSON.parse(String(readFileSync(manifestFile)))
    const id = `${String(manifest.name)}@${String(manifest.version)}`
    if (seen.has(id)) continue
    const { approved, license } = getVerdict(manifest, policy, allowed)
    seen.set(
      id,
      approved ? null : { name: String(manifest.name), version: String(manifest.version), license },
    )
  }
  const unapproved = [...seen.values()]
    .filter((entry) => entry !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
  return { evaluated: seen.size, unapproved }
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression, ArrowFunction, ObjectLiteral, BooleanLiteral: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  const cwd = process.cwd()
  try {
    const { source, configuration } = getLicensePolicy(cwd)
    process.stdout.write(
      JSON.stringify({ ok: true, source, ...evaluateLicenses(cwd, configuration) }),
    )
  } catch (error) {
    process.stdout.write(
      JSON.stringify({ ok: false, reason: error instanceof Error ? error.message : String(error) }),
    )
  }
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression, ArrowFunction, ObjectLiteral, BooleanLiteral
