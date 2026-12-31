// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The contract's report as a SARIF 2.1.0 log, so GitHub code scanning and editors that read SARIF can show a
// failing check where it happens. `renderSarif` is pure: it reads the report `buildReport` made and nothing else.
//
// Which checks become results: every check that failed, and every check whose result is degraded (a finding that
// does not block, or "not evaluated" with no exception recorded). A pass, a skip and a "not evaluated" that an
// exception record accepts say nothing a reader must act on. Each result is level "error", because the log has
// no softer level that a code-scanning consumer treats as a finding to fix.

/** The SARIF version this module writes. */
export const SARIF_VERSION = "2.1.0"

/** The schema location the SARIF specification names for version 2.1.0. */
export const SARIF_SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json"

/**
 * The most places one result names. GitHub's "SARIF support for code scanning" page (read 2026-12-26) shows at most
 * 100 locations of a result and rejects a file with a result of more than 1,000, so a check that names more places
 * becomes several results of up to 100 each, and code scanning shows every place.
 */
const LOCATIONS_PER_RESULT = 100

const DRIVER_NAME = "internal-package-contract"
const DRIVER_URI = "https://github.com/MaverickCER/internal-package-contract"

/** Result classes that become results. */
const REPORTED = new Set(["fail", "unexcepted", "warn"])

// A rationale is split into words first, and only a short word is matched, so a long run of path characters can
// never make the match slow. A word is a repository-relative path of a source or document file, then `:line` and an
// optional `:column`. The extension list keeps a host and port (`example.com:443`) and a time (`10:30`) from reading
// as a place. A word under a scheme (`https://`), at the filesystem root or in a parent directory is not one.
const SEPARATORS = /[\s"'`()<>[\],;]+/
const MAX_WORD = 300
const PLACE =
  /^((?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:[cm]?[jt]sx?|json|jsonc|md|mdx|ya?ml|css|html|sh|toml)):(\d+)(?::(\d+))?$/

/**
 * @param {string} text - a rationale.
 * @returns {{ uri: string, line: number, column?: number }[]} the repository-relative places it names, each once, in order.
 */
export function getLocationsIn(text) {
  const places = []
  const seen = new Set()
  for (const word of text.split(SEPARATORS)) {
    if (word.length > MAX_WORD) continue
    const match = PLACE.exec(word.replace(/[.:]+$/, ""))
    if (match === null) continue
    const [, file, line, column] = match
    const uri = file.replace(/^\.\//, "")
    // With no column, `Number(column)` is NaN, which is not below 1.
    if (uri.split("/").includes("..") || Number(line) < 1 || Number(column) < 1) continue
    const key = `${uri}:${line}:${String(column)}`
    if (seen.has(key)) continue
    seen.add(key)
    places.push({
      uri,
      line: Number(line),
      ...(column === undefined ? {} : { column: Number(column) }),
    })
  }
  return places
}

/**
 * @param {{ uri: string, line: number, column?: number }} place
 */
function getLocationOf(place) {
  return {
    physicalLocation: {
      artifactLocation: { uri: place.uri, uriBaseId: "%SRCROOT%" },
      region: {
        startLine: place.line,
        ...(place.column === undefined ? {} : { startColumn: place.column }),
      },
    },
  }
}

/**
 * @template T
 * @param {readonly T[]} places
 * @returns {T[][]} the places in runs of at most LOCATIONS_PER_RESULT, in order; one empty run for none.
 */
function getPartsOf(places) {
  if (places.length === 0) return [[]]
  return Array.from({ length: Math.ceil(places.length / LOCATIONS_PER_RESULT) }, (_, index) =>
    places.slice(index * LOCATIONS_PER_RESULT, (index + 1) * LOCATIONS_PER_RESULT),
  )
}

/**
 * @param {{ checks: readonly { id: string, class: string, rationale: string }[], advisory?: readonly string[], passed: boolean, generatedAt: string }} report
 * @param {{ toolVersion: string }} options - the version of the standard that ran the contract.
 * @returns {any} a SARIF 2.1.0 log with one run: a result for each failing check, or one for each 100 places it names.
 */
export function renderSarif(report, { toolVersion }) {
  const reported = report.checks.filter((check) => REPORTED.has(check.class))
  const rules = reported.map((check) => ({
    id: check.id,
    name: check.id,
    shortDescription: { text: `The ${check.id} check of the contract.` },
  }))
  const results = reported.flatMap((check, ruleIndex) => {
    const first = check.rationale.split("\n", 1)[0]
    const text =
      first.trim() === "" ? `${check.id} failed. See the contract report for why.` : first
    const places = getLocationsIn(check.rationale)
    const parts = getPartsOf(places)
    return parts.map((part, index) => ({
      ruleId: check.id,
      ruleIndex,
      level: "error",
      message: {
        text:
          parts.length === 1
            ? text
            : `${text} (places ${String(index * LOCATIONS_PER_RESULT + 1)}-${String(index * LOCATIONS_PER_RESULT + part.length)} of ${String(places.length)})`,
      },
      ...(part.length > 0 ? { locations: part.map(getLocationOf) } : {}),
      properties: { class: check.class, advisory: report.advisory?.includes(check.id) === true },
    }))
  })
  return {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: { name: DRIVER_NAME, version: toolVersion, informationUri: DRIVER_URI, rules },
        },
        invocations: [{ executionSuccessful: report.passed, endTimeUtc: report.generatedAt }],
        results,
      },
    ],
  }
}
