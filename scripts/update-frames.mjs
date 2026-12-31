// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The update time frames for the dependencies a package ships, and the rule that judges them. `UpdateFrames`
// (checks/update-frames.ts) runs scripts/check-update-frames.mjs, which asks the npm registry when each release came
// out and hands the answers to `getFrameProblems`. SECURITY.md, "Dependency remediation time frames", states the same
// numbers (test/security-policy-frames.test.ts).
//
//   - A patch or minor release of the installed major is taken within `UPDATE_DAYS.minor` days of its release.
//   - A newer major, the registry's `latest`, is taken, or declined with a reason in DECLINED_PATH, within
//     `UPDATE_DAYS.major` days of its first release.
//
// Only stable versions (x.y.z) count, and nothing newer than `latest`, so a prerelease or a stray publish above the
// tag a package's own maintainers point users at sets no deadline. A dependency installed from anywhere but the
// public npm registry (git, a file, another registry) has no release dates there, so it is named and not judged.

import { getIsPackageSpec } from "./socket-score-cache.mjs"

/** Where a lockfile entry must come from for its release dates to be asked of the npm registry. */
export const PUBLIC_REGISTRY = "https://registry.npmjs.org/"

/**
 * Which shipped dependencies to ask the registry about, and under which name.
 * @param {{ dependencies?: Record<string, string> }} manifest - package.json.
 * @param {{ packages?: Record<string, { version?: string, resolved?: string, name?: string, link?: boolean }> } | undefined} lock
 *   - package-lock.json.
 * @returns {{ installed: Record<string, string>, lookup: Record<string, string>, outside: string[], unknown: string[] }}
 *   the installed version and registry name of each dependency to judge, the ones installed from elsewhere, and the
 *   ones the lockfile has no version for.
 */
export function getLookupPlan(manifest, lock) {
  const installed = Object.create(null)
  const lookup = Object.create(null)
  const outside = []
  const unknown = []
  for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
    const entry = lock?.packages?.[`node_modules/${name}`]
    if (
      entry?.link === true ||
      (typeof entry?.resolved === "string" && !entry.resolved.startsWith(PUBLIC_REGISTRY))
    ) {
      outside.push(name)
      continue
    }
    // An alias (`"foo": "npm:bar@1"`) is installed as foo but published as bar; the lockfile keeps bar as `name`.
    const published = typeof entry?.name === "string" ? entry.name : name
    if (!getIsPackageSpec(published, entry?.version)) {
      unknown.push(name)
      continue
    }
    installed[name] = entry.version
    lookup[name] = published
  }
  return { installed, lookup, outside, unknown }
}

/** @param {string} name @param {string} version @returns {string} the step that takes an npm dependency to a release. */
const getNpmUpdate = (name, version) => `Run \`npm install ${name}@^${version}\`, then the tests.`

/** Days a shipped dependency may stay behind an update: a patch or minor of its own major, or a new major. */
export const UPDATE_DAYS = Object.freeze({ minor: 90, major: 180 })

/** Where a package records the majors it declines, and why. */
export const DECLINED_PATH = ".repo-contract/declined-updates.json"

const DAY_MS = 86_400_000
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/u
const DECLINED_FIELDS = ["name", "major", "reason"]

/**
 * @param {string} version
 * @returns {number[] | undefined} its three numbers, or undefined for anything but a stable x.y.z version.
 */
function getParts(version) {
  const match = STABLE.exec(version)
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} negative, zero or positive, as `a` is older than, the same as or newer than `b`.
 */
function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/**
 * @param {number} ms
 * @returns {string} the UTC day, as YYYY-MM-DD.
 */
function getDay(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * Reads the declined-majors file. Each entry names a dependency, the major it declines and why.
 * @param {string | undefined} text - the file's text, or undefined when there is none.
 * @returns {{ declined: { name: string, major: number, reason: string }[], problems: string[] }}
 */
export function readDeclined(text) {
  if (text === undefined) return { declined: [], problems: [] }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      declined: [],
      problems: [`${DECLINED_PATH} is not JSON. Fix it, or delete it if no major is declined.`],
    }
  }
  if (!Array.isArray(parsed)) {
    return {
      declined: [],
      problems: [
        `${DECLINED_PATH} must be a list of { "name", "major", "reason" } entries. Make it one.`,
      ],
    }
  }
  const declined = []
  const problems = []
  for (const [index, entry] of parsed.entries()) {
    const at = `${DECLINED_PATH}[${String(index)}]`
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push(`${at} must be an object with "name", "major" and "reason". Make it one.`)
      continue
    }
    const unknown = Object.keys(entry).filter((key) => !DECLINED_FIELDS.includes(key))
    if (unknown.length > 0) {
      problems.push(
        `${at} has a field the check does not read: ${unknown.map((key) => JSON.stringify(key)).join(", ")}. Remove it; the fields are ${DECLINED_FIELDS.join(", ")}.`,
      )
    }
    const { name, major, reason } = entry
    if (typeof name !== "string" || name === "")
      problems.push(`${at}.name must name a dependency. Set it to the package name.`)
    if (!Number.isInteger(major) || major < 0)
      problems.push(`${at}.major must be the major version declined, as a whole number. Set it.`)
    if (typeof reason !== "string" || reason.trim().length < 20)
      problems.push(
        `${at}.reason must say why the major is declined, in at least 20 characters. Write the reason.`,
      )
    declined.push({ name, major, reason })
  }
  return { declined: problems.length === 0 ? declined : [], problems }
}

/**
 * Judges each shipped dependency against the update time frames.
 * @param {object} input
 * @param {Readonly<Record<string, string>>} input.installed - each shipped dependency's installed version.
 * @param {Readonly<Record<string, { latest: string, time: Readonly<Record<string, string>> }>>} input.registry -
 *   what npm says of each: the `latest` dist-tag, and when each version was published.
 * @param {readonly { name: string, major: number }[]} input.declined - the majors declined in writing.
 * @param {number} input.now - the clock, in milliseconds.
 * @param {(name: string, version: string) => string} [input.update] - what to do about a release that is past its frame;
 *   the npm command unless the caller judges something else, such as a GitHub Action.
 * @returns {string[]} one problem per dependency past a frame, each saying what to do; empty when none is.
 */
export function getFrameProblems({ installed, registry, declined, now, update = getNpmUpdate }) {
  const problems = []
  for (const name of Object.keys(installed).sort()) {
    const current = getParts(installed[name])
    const known = registry[name]
    if (current === undefined || known === undefined) continue
    const latest = getParts(known.latest)
    if (latest === undefined) continue
    const released = Object.entries(known.time)
      .map(([version, when]) => ({ version, numbers: getParts(version), at: Date.parse(when) }))
      .filter((entry) => entry.numbers !== undefined && !Number.isNaN(entry.at))
      .filter((entry) => compare(entry.numbers, latest) <= 0)

    const sameMajor = released
      .filter((entry) => entry.numbers[0] === current[0] && compare(entry.numbers, current) > 0)
      .filter((entry) => now - entry.at > UPDATE_DAYS.minor * DAY_MS)
      .sort((a, b) => compare(b.numbers, a.numbers))[0]
    if (sameMajor !== undefined) {
      problems.push(
        `${name} is at ${installed[name]}; ${sameMajor.version} came out on ${getDay(sameMajor.at)}, more than ${String(UPDATE_DAYS.minor)} days ago. Upgrade to it. ${update(name, sameMajor.version)}`,
      )
    }

    if (latest[0] > current[0] && !declined.some((d) => d.name === name && d.major === latest[0])) {
      const first = released
        .filter((entry) => entry.numbers[0] === latest[0])
        .sort((a, b) => a.at - b.at)[0]
      if (first !== undefined && now - first.at > UPDATE_DAYS.major * DAY_MS) {
        problems.push(
          `${name} is on major ${String(current[0])}; major ${String(latest[0])} came out on ${getDay(first.at)}, more than ${String(UPDATE_DAYS.major)} days ago. Upgrade to it, or decline it with a reason in ${DECLINED_PATH}.`,
        )
      }
    }
  }
  return problems
}
