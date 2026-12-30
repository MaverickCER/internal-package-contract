// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Renders the OWASP ASVS map. Reads the map (`specs/asvs.json`) and returns `specs/asvs.md`, `specs/asvs-host.md`
 * (the requirements the application meets itself) and the counts block in the README between `<!-- ASVS:START -->`
 * and `<!-- ASVS:END -->`. `scripts/run-asvs-render.mjs` writes them (`npm run asvs:render`) or compares them
 * (`npm run asvs:check`).
 *
 * The README block, with the Level 1 line, is rendered only while every Level 1 row passes `level1Failures`. While
 * one fails, the block says Level 1 is not complete, so the README never states Level 1 without the map behind it.
 * A README that has no block gets one under the heading `## Security and supply chain`.
 */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { ANSWERS, getLevel1Failures, getPercentages } from "./guard.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

export const START = "<!-- ASVS:START -->"
export const END = "<!-- ASVS:END -->"
export const HEADING = "## Security and supply chain"
export const LINE = "Built to OWASP ASVS 5.0 Level 1, working toward Level 3."
const STATEMENT =
  "This describes engineering practice and the mapped tests, not a certification, audit result or legal claim."

/** Text as Prettier writes it in a table cell: `*` and underscores at a word edge are escaped, `|` and line breaks too. */
function getCellText(value) {
  return String(value)
    .replaceAll(/\s*\n\s*/g, " ")
    .replaceAll("\\", "\\\\")
    .replaceAll("*", "\\*")
    .replaceAll("|", "\\|")
    .replaceAll(/(^|[^\p{L}\p{N}_])(_+)|(_+)([^\p{L}\p{N}_]|$)/gu, (_, a, b, c, d) =>
      b === undefined ? `\\${c}${d}` : `${a}\\${b}`,
    )
}

/** A code span that text with backticks cannot end early: its backtick run is longer than any inside, padded at a backtick edge. */
function getCode(value) {
  const text = String(value).replaceAll("|", "\\|")
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length))
  const ticks = "`".repeat(longest + 1)
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : ""
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/** A Markdown table, aligned the way Prettier aligns it. Cells are already escaped. */
function getTable(header, body) {
  const cells = [header, ...body]
  const widths = header.map((_, column) =>
    Math.max(3, ...cells.map((row) => [...String(row[column])].length)),
  )
  const getLine = (row) =>
    `| ${row.map((cell, column) => String(cell) + " ".repeat(widths[column] - [...String(cell)].length)).join(" | ")} |`
  return [
    getLine(cells[0]),
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
    ...cells.slice(1).map(getLine),
  ].join("\n")
}

/** The evidence, pointer or reason cell of a row. */
function getProof(row) {
  let text
  if (row.applicability === "applies") {
    text = (row.evidence ?? [])
      .map((entry) =>
        entry.test === undefined
          ? `${getCode(entry.doc)} "${getCellText(entry.heading)}"`
          : `${getCode(entry.test)} "${getCellText(entry.title)}"`,
      )
      .join("; ")
  } else if (row.applicability === "consumer") {
    text = getCode(row.pointer)
  } else {
    text = getCellText(row.reason)
    if (row.scope === "host")
      text = `${text} ${ANSWERS.map((name) => getCellText(row.answers?.[name] ?? "")).join(" ")}`
  }
  return row.note === undefined ? text : [text, getCellText(row.note)].filter(Boolean).join(" ")
}

/** The gap and next step of a row, or an empty cell. */
function getGapOf(row) {
  return row.gap === undefined ? "" : `${getCellText(row.gap)}. Next: ${getCellText(row.next)}`
}

/** The counts table: one row per level. */
function getCountsTable(map) {
  const figures = getPercentages(map)
  return getTable(
    ["Level", "Rows", "Met", "Assisted", "Open", "Your application's duty", "Not applicable"],
    [1, 2, 3].map((level) => {
      const of = figures[level]
      return [
        level,
        map.rows.filter((row) => row.level === level).length,
        of.met,
        of.assisted,
        of.open,
        of.host,
        of.none,
      ]
    }),
  )
}

/** The text of `specs/asvs-host.md`: the requirements the application meets itself, by level. */
export function renderHostList(map) {
  const sections = [1, 2, 3].flatMap((level) => {
    const rows = map.rows.filter((row) => row.level === level && row.scope === "host")
    if (rows.length === 0) return []
    return [
      `## Level ${level}`,
      "",
      getTable(
        ["Id", "Requirement", "Why the package has no part"],
        rows.map((row) => [row.id, getCellText(row.text), getCellText(row.reason)]),
      ),
      "",
    ]
  })
  return [
    "# Requirements your application meets itself",
    "",
    "This file is generated from `specs/asvs.json` by `npm run asvs:render`. Do not edit it by hand.",
    "",
    `The package has no part in the flow of these ${map.standard} ${map.version} requirements. They are not counted as met or covered: they are your application's duty.`,
    "",
    ...sections,
  ].join("\n")
}

/** The text of `specs/asvs.md`. */
export function renderMap(map) {
  const sections = [1, 2, 3].flatMap((level) => {
    const rows = map.rows.filter((row) => row.level === level)
    const chapters = [...new Set(rows.map((row) => row.chapter))]
    return [
      `## Level ${level}`,
      "",
      ...chapters.flatMap((chapter) => [
        `### ${chapter}`,
        "",
        getTable(
          [
            "Id",
            "Applicability",
            "Status",
            "Requirement",
            "Evidence, pointer or reason",
            "Gap and next",
          ],
          rows
            .filter((row) => row.chapter === chapter)
            .map((row) => [
              row.id,
              row.scope === undefined ? row.applicability : `${row.applicability} (${row.scope})`,
              row.status,
              getCellText(row.text),
              getProof(row),
              getGapOf(row),
            ]),
        ),
        "",
      ]),
    ]
  })
  return [
    "# OWASP ASVS 5.0 map",
    "",
    "This file is generated from `specs/asvs.json` by `npm run asvs:render`. Do not edit it by hand.",
    "",
    `- Standard: ${map.standard} ${map.version}`,
    `- Source: ${map.source}`,
    `- Read: ${map.read}`,
    `- Requirements: ${map.rows.length}`,
    "",
    "Applicability: `applies` means this package implements or enforces the requirement itself, and the evidence names the test or the document. `consumer` means the host application does it, and the pointer names the section that says how. `not applicable` carries the reason and a scope: `host` rows are the application's to meet and are listed beside this file, `none` rows concern no application of the package. A `partial` or `planned` row names its gap and the next step.",
    "",
    STATEMENT,
    "",
    "## Counts",
    "",
    getCountsTable(map),
    "",
    ...sections,
  ].join("\n")
}

/** The share of applicable rows covered at Level 1 and at Level 2, each on its own. */
function getPercentageLines(map) {
  const figures = getPercentages(map)
  return [1, 2]
    .map((level) => {
      const of = figures[level]
      return `Level ${level}: ${of.covered} of ${of.applicable} applicable rows covered (${of.coveredPercent}%).`
    })
    .concat(
      "Covered means met, or the app's duty with a helper, a test that checks it and a documented line.",
    )
    .join(" ")
}

/** Where the README links the host list: `hostUrl`, else beside the map's own link. */
function getHostLink(map) {
  return map.hostUrl ?? (map.mapUrl ?? "specs/asvs.md").replace(/asvs\.md$/, "asvs-host.md")
}

/**
 * The README block, markers included. The Level 1 line, and the sentence that says what the app must meet itself,
 * appear only when the Level 1 gate passes; the counts and the shares always show.
 * @param map - The map.
 * @param passes - Whether the Level 1 gate passes.
 */
export function renderBlock(map, passes = true) {
  const rest = getPercentages(map)[1].host
  return [
    START,
    "",
    ...(passes
      ? [
          LINE,
          "",
          `This covers the package's own code. Your application must meet ${rest} further Level 1 requirements itself: [the list](${getHostLink(map)}).`,
        ]
      : ["Level 1 is not complete: the open rows are listed in the map."]),
    "",
    getCountsTable(map),
    "",
    getPercentageLines(map),
    "",
    `${STATEMENT} The full map, with the test or document behind each row, is [specs/asvs.md](${map.mapUrl ?? "specs/asvs.md"}).`,
    END,
  ].join("\n")
}

/** The README text with the block in place: replaced between the markers, or inserted under the heading. */
export function renderReadme(readme, block) {
  const start = readme.indexOf(START)
  const end = readme.indexOf(END, start)
  if (start !== -1 && end !== -1)
    return readme.slice(0, start) + block + readme.slice(end + END.length)
  const heading = readme.indexOf(HEADING)
  if (heading === -1) throw new Error(`README.md has no "${HEADING}" heading. Add that heading.`)
  const after = heading + HEADING.length
  return `${readme.slice(0, after)}\n\n${block}${readme.slice(after)}`
}

/**
 * Renders the map file, the host list and the README block from the map.
 * @param options.root - The repository root.
 * @param options.map - The map file, relative to the root.
 * @param options.write - Write the files; otherwise only compare.
 * @returns `problems` (the Level 1 failures; the README block is absent while there are any) and `stale` (the files
 * that differ from what the map renders).
 */
export function renderAll({ root, map = "specs/asvs.json", write = false }) {
  const mapFile = path.join(root, map)
  const base = mapFile.slice(0, -".json".length)
  const mdFile = `${base}.md`
  const readmeFile = path.join(root, "README.md")
  const hostFile = `${base}-host.md`
  const data = JSON.parse(String(readFileSync(mapFile)))
  const problems = getLevel1Failures(data, root)
  const generated = [
    [mdFile, renderMap(data)],
    [hostFile, renderHostList(data)],
  ]
  const current = readFileSync(readmeFile, "utf8")
  const readme = renderReadme(current, renderBlock(data, problems.length === 0))
  const stale = []
  for (const [file, text] of generated)
    if (!existsSync(file) || readFileSync(file, "utf8") !== text)
      stale.push(path.relative(root, file))
  if (current !== readme) stale.push("README.md")
  if (write) {
    for (const [file, text] of generated) writeFileAtomic(file, text)
    writeFileAtomic(readmeFile, readme)
  }
  return { problems, stale }
}
