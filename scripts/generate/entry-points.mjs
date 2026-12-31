// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The "entry-points" region: one row per entry point a package publishes, from `exports` in `package.json` and
// what only a person can say about each (`docs/surface.json`). The export name, the entry point's existence and
// the number of rows are derived. So a table can no longer omit an entry point or list one that is gone. The
// source folder, runtime constraint, stability tier and purpose are the person's. They are kept in one place
// instead of in every document that lists the entry points. Generation stops, and `GeneratedRegions` fails, on
// an entry point without a surface entry or a surface entry without an export. A missing field or an unknown
// tier stops it too.

const TIERS = ["Stable", "Experimental", "Internal"]
const FIELDS = ["source", "environment", "tier", "purpose"]

/**
 * The tier column's header. Before 1.0.0 a breaking change ships as a minor (VERSIONING.md), so a bare "Stable" would
 * read as a stronger promise than the package makes; the header says what Stable means there.
 * @param {unknown} version - the package's version.
 * @returns {string}
 */
export function getTierHeader(version) {
  return typeof version === "string" && version.startsWith("0.")
    ? "Tier (0.x: a break ships as a minor, with a changeset)"
    : "Tier"
}

/**
 * @param {Record<string, unknown>} exportsMap - a package's `exports`.
 * @returns {string[]} the entry points a reader can import: no `./package.json`, no wildcard patterns.
 */
export function getPublishedEntries(exportsMap) {
  return Object.keys(exportsMap).filter((key) => key !== "./package.json" && !key.includes("*"))
}

/**
 * @param {string} name - the package name.
 * @param {string} key - an `exports` key.
 * @returns {string} what a reader writes to import it.
 */
export function getSpecifier(name, key) {
  // For the root key "." the slice is empty, so the same expression covers both.
  return `${name}${key.slice(1)}`
}

/**
 * @param {{ name: string, version?: string, exports?: Record<string, unknown> }} pkg
 * @param {unknown} surface - the parsed `docs/surface.json`.
 * @returns {{ problems: string[], rows: string[][] }} the table's header row first, then one row per entry point.
 */
export function getEntryPointRows(pkg, surface) {
  /** @type {string[]} */
  const problems = []
  const entries = surface?.entries
  if (entries === null || typeof entries !== "object" || Array.isArray(entries)) {
    return { problems: ['docs/surface.json needs an "entries" object.'], rows: [] }
  }
  const published = getPublishedEntries(pkg.exports ?? {})
  const isPublished = new Set(published)
  for (const key of published) {
    if (!(key in entries))
      problems.push(
        `docs/surface.json has no entry for "${key}", which package.json exports. Add the entry to it.`,
      )
  }
  for (const key of Object.keys(entries)) {
    if (!isPublished.has(key)) {
      problems.push(
        `docs/surface.json lists "${key}", which package.json does not export. Remove the entry or export it.`,
      )
    }
  }
  const rows = [["Export", "Source", "Environment", getTierHeader(pkg.version), "Purpose"]]
  for (const key of published.filter((entry) => entry in entries)) {
    const entry = entries[key]
    const missing = FIELDS.filter(
      (field) => typeof entry[field] !== "string" || entry[field].trim() === "",
    )
    if (missing.length > 0) {
      problems.push(`docs/surface.json entry "${key}" needs ${missing.join(", ")}. Add each field.`)
      continue
    }
    if (!TIERS.includes(entry.tier)) {
      problems.push(
        `docs/surface.json entry "${key}" has tier "${entry.tier}"; use ${TIERS.join(", ")}.`,
      )
      continue
    }
    rows.push([
      `\`${getSpecifier(pkg.name, key)}\``,
      `\`${entry.source}\``,
      entry.environment,
      entry.tier,
      entry.purpose,
    ])
  }
  return { problems, rows }
}

/**
 * @param {string[][]} rows - header first.
 * @returns {string} a Markdown table, unpadded; the caller formats it with the package's Prettier settings.
 */
export function getToTable(rows) {
  const getCells = (row) => `| ${row.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`
  return [
    getCells(rows[0]),
    `| ${rows[0].map(() => "---").join(" | ")} |`,
    ...rows.slice(1).map(getCells),
  ].join("\n")
}
