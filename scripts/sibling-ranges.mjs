// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The sibling-range gate: every MaverickCER package this package depends on must have a range that admits its latest
// published version. A range that excludes it makes a consumer on the current sibling install a second, older copy,
// and the code here then runs against the old one. scripts/check-sibling-ranges.mjs asks the registry for the latest
// versions; this module judges them, offline.

/** The packages counted as siblings unless a caller names its own: every `@maverickcer/` package and the three published without the scope. */
export const DEFAULT_SIBLINGS = Object.freeze([
  "@maverickcer/*",
  "repo-contract",
  "data-cap",
  "internal-package-contract",
])

/** The package.json sections whose ranges a consumer or this package's own run installs from. */
const SECTIONS = ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"]

/**
 * @param {string} name
 * @param {readonly string[]} [siblings] - exact names, and `@scope/*` for every package of a scope.
 * @returns {boolean} whether `name` is one of the siblings.
 */
export function getIsSibling(name, siblings = DEFAULT_SIBLINGS) {
  return siblings.some((pattern) =>
    pattern.endsWith("/*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
  )
}

/** @param {string} spec @returns {boolean} whether the spec names a registry version rather than a git or file source. */
function getIsRegistrySpec(spec) {
  return !/[:/#]/u.test(spec)
}

/** @param {string} version @returns {[number, number, number] | undefined} a plain release version, else undefined. */
function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
}

/** @param {string} range - with no space around it. @returns {string} the `^` or `~` it starts with, or nothing. */
function getOperator(range) {
  return ["^", "~"].find((mark) => range.startsWith(mark)) ?? ""
}

/** @param {readonly number[]} a @param {readonly number[]} b @returns {number} negative, zero or positive, as a sorts. */
function compare(a, b) {
  const differences = a.map((part, index) => part - Number(b[index]))
  return differences.find((difference) => difference !== 0) ?? 0
}

/**
 * Whether a range admits a version, for the three forms the siblings use: `^x.y.z`, `~x.y.z` and an exact `x.y.z`,
 * read the way npm reads them (a caret below 1.0.0 keeps the minor line, below 0.1.0 the patch).
 * @param {string} range
 * @param {string} version
 * @returns {boolean | undefined} undefined when either is in a form this cannot judge, so the caller fails closed.
 */
export function getRangeAdmits(range, version) {
  const target = parseVersion(version)
  const written = range.trim()
  const operator = getOperator(written)
  const floor = parseVersion(written.slice(operator.length))
  if (target === undefined || floor === undefined) return undefined
  const [major, minor, patch] = floor
  let ceiling
  if (operator === "") ceiling = [major, minor, patch + 1]
  else if (operator === "~") ceiling = [major, minor + 1, 0]
  else if (major > 0) ceiling = [major + 1, 0, 0]
  else if (minor > 0) ceiling = [0, minor + 1, 0]
  else ceiling = [0, 0, patch + 1]
  return compare(target, floor) >= 0 && compare(target, ceiling) < 0
}

/**
 * @param {string} packageJson
 * @param {readonly string[]} siblings
 * @returns {{ section: string, name: string, range: string }[]} every registry dependency on a sibling.
 */
function getSiblingEntries(packageJson, siblings) {
  const pkg = JSON.parse(packageJson)
  const entries = []
  for (const section of SECTIONS) {
    for (const [name, range] of Object.entries(pkg[section] ?? {})) {
      if (getIsSibling(name, siblings) && typeof range === "string" && getIsRegistrySpec(range))
        entries.push({ section, name, range })
    }
  }
  return entries
}

/**
 * @param {string} packageJson
 * @param {readonly string[]} [siblings] - as {@link getIsSibling} reads them.
 * @returns {string[]} the siblings to look up, each once, sorted. A git or file dependency is left out: PinConsistency
 * judges those pins.
 */
export function getSiblingNames(packageJson, siblings = DEFAULT_SIBLINGS) {
  return [...new Set(getSiblingEntries(packageJson, siblings).map((entry) => entry.name))].sort()
}

/**
 * @param {string} packageJson
 * @param {Readonly<Record<string, string | undefined>>} latest the latest published version of each sibling.
 * @param {{ siblings?: readonly string[], unanswered?: ReadonlySet<string> }} [options] - `siblings` as
 * {@link getIsSibling} reads them; `unanswered` names the siblings the registry did not answer for, which the caller
 * reports itself, so they are left out here.
 * @returns {string[]} one message per sibling range that excludes its latest version or cannot be judged.
 */
export function getSiblingRangeProblems(packageJson, latest, options = {}) {
  const problems = []
  const unanswered = options.unanswered ?? new Set()
  for (const { section, name, range } of getSiblingEntries(
    packageJson,
    options.siblings ?? DEFAULT_SIBLINGS,
  )) {
    if (unanswered.has(name)) continue
    const version = Object.hasOwn(latest, name) ? latest[name] : undefined
    if (version === undefined) {
      problems.push(
        `The latest published version of "${name}" is unknown, so its range cannot be judged. Check that \`npm view ${name} version\` answers, then run this again.`,
      )
      continue
    }
    const admits = getRangeAdmits(range, version)
    if (admits === undefined) {
      problems.push(
        `package.json ${section} "${name}" is "${range}", a form this check cannot judge. Write it as ^x.y.z, ~x.y.z or x.y.z, then run this again.`,
      )
    } else if (!admits) {
      problems.push(
        `package.json ${section} "${name}" is "${range}", which excludes ${version}, the latest published version. Change it to "${getOperator(range.trim())}${version}", run npm install, then run this again.`,
      )
    }
  }
  // A sibling with no known version is named once, however many sections list it.
  return [...new Set(problems)]
}
