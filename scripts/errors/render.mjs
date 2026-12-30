// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Writes and checks the error pages under docs/errors/: one Markdown page per code, the index ERRORS.md and the
// report errors.json. The layout follows what @maverickcer/error-cap writes (`error-cap report`,
// src/report-plan/report-plan.ts), so the release that adds error-cap can switch to its generator and keep the
// same files. The CORE errors error-cap adds to its own report are not listed here. This file imports no package.
//
//   node scripts/errors/render.mjs --check   exit 1 when a page is missing, stale or extra
//   node scripts/errors/render.mjs --write   write every page and remove pages for codes that no longer exist

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { writeFileAtomic } from "../write-file-atomic.mjs"
import { IPC_ERRORS } from "./catalog.mjs"
import { getIsEntryPoint } from "../entry-point.mjs"

/** The folder the pages are written to, relative to the package root. */
export const PAGES_DIRECTORY = "docs/errors"

/** The level error-cap gives a category when a definition names none. */
const LEVEL_BY_CATEGORY = {
  validation: "info",
  cancellation: "info",
  "not-found": "info",
  conflict: "warning",
  "rate-limit": "warning",
  timeout: "warning",
  network: "warning",
  unavailable: "warning",
  authorization: "warning",
  authentication: "warning",
  payment: "warning",
  integrity: "warning",
}

/** error-cap's default level: `info` for a fix-input step, then by category, else `error`. */
function getLevelOf(entry) {
  if (entry.troubleshooting?.action === "fix-input") return "info"
  return LEVEL_BY_CATEGORY[entry.category] ?? "error"
}

/** Text for one table cell: line breaks become a space and a pipe is escaped. */
export function getCellText(text) {
  return text.replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, " ").replace(/[\\|]/g, (c) => `\\${c}`)
}

/**
 * Lays out a table with every column padded to its widest cell, the way Prettier writes one.
 * @param {readonly string[]} head - the header cells.
 * @param {readonly (readonly string[])[]} rows - the body rows.
 * @returns {string[]} the lines of the table.
 */
export function getTableLines(head, rows) {
  const widths = head.map((cell, at) =>
    Math.max(cell.length, 3, ...rows.map((row) => row[at].length)),
  )
  const getLine = (cells) => `| ${cells.map((cell, at) => cell.padEnd(widths[at])).join(" | ")} |`
  return [getLine(head), getLine(widths.map((width) => "-".repeat(width))), ...rows.map(getLine)]
}

/** The error-cap definition fields a page shows, with its defaults applied. */
function describe(code, entry, catalog) {
  const full = `${catalog.namespace}.${code}`
  return {
    full,
    level: getLevelOf(entry),
    messageId: full.toLowerCase(),
    retryable: String(entry.retry?.retryable ?? "unknown"),
    docs: `${catalog.docsBase.replace(/\/+$/, "")}/${full}`,
  }
}

/** One page: the code, a field table, then what the reader and the developer do. */
function getPageText(code, entry, catalog) {
  const fields = describe(code, entry, catalog)
  const rows = [
    ["Category", entry.category],
    ["Level", fields.level],
    ["Message", getCellText(entry.publicMessage)],
    ["Message id", fields.messageId],
    ["Retry", fields.retryable],
  ]
  if (entry.httpStatus !== undefined) rows.push(["HTTP status", String(entry.httpStatus)])
  const lines = [`# ${fields.full}`, "", `Code: \`${fields.full}\``, ""]
  lines.push(...getTableLines(["Field", "Value"], rows), "")
  if (entry.troubleshooting !== null) {
    lines.push(
      "## What the reader can do",
      "",
      `${entry.troubleshooting.text} (${entry.troubleshooting.action})`,
      "",
    )
  }
  if (entry.developerFix !== undefined)
    lines.push("## What the developer does", "", entry.developerFix, "")
  return `${lines.join("\n").trimEnd()}\n`
}

/** The index: one table row per error, with the columns of error-cap's `ERRORS.md`. */
function getIndexText(catalog) {
  const head = [
    "Code",
    "Level",
    "Category",
    "Message id",
    "Message",
    "What the reader can do",
    "What the developer does",
    "Fixable by reader",
    "Retry",
    "Parameters",
    "Surfaces",
  ]
  const rows = Object.keys(catalog.errors)
    .sort()
    .map((code) => {
      const entry = catalog.errors[code]
      const fields = describe(code, entry, catalog)
      const help =
        entry.troubleshooting === null
          ? "nothing"
          : `${entry.troubleshooting.action}: ${entry.troubleshooting.text}`
      const fixable =
        entry.troubleshooting?.action === "fix-input" ||
        entry.troubleshooting?.action === "use-another-method"
      return [
        `[${fields.full}](${fields.full}.md)`,
        fields.level,
        entry.category,
        fields.messageId,
        getCellText(entry.publicMessage),
        getCellText(help),
        getCellText(entry.developerFix ?? ""),
        fixable ? "yes" : "no",
        fields.retryable,
        "",
        "thrown, returned, experienced",
      ]
    })
  return `${[
    `# Errors of ${catalog.owner}`,
    "",
    "Generated from the package's error definitions. Do not edit by hand.",
    "",
    'A package reads the same entries in code: `import { IPC_ERRORS } from "@maverickcer/internal-package-contract/errors"`.',
    "",
    ...getTableLines(head, rows),
  ].join("\n")}\n`
}

/** The report as error-cap's `createErrorReport` builds it: sorted by code, every field in its order. */
function reportText(catalog) {
  const errors = Object.keys(catalog.errors)
    .sort()
    .map((code) => {
      const entry = catalog.errors[code]
      const fields = describe(code, entry, catalog)
      return {
        code: fields.full,
        version: 1,
        category: entry.category,
        messageId: fields.messageId,
        level: fields.level,
        groups: [],
        message: entry.publicMessage,
        troubleshooting:
          entry.troubleshooting === null
            ? null
            : {
                id: `${fields.messageId}.troubleshooting`,
                action: entry.troubleshooting.action,
                text: entry.troubleshooting.text,
              },
        userFixable:
          entry.troubleshooting?.action === "fix-input" ||
          entry.troubleshooting?.action === "use-another-method",
        retry: entry.retry ?? { retryable: "unknown" },
        parameters: {},
        surfaces: ["thrown", "returned", "experienced"],
        owner: catalog.owner,
        developerFix: entry.developerFix,
        httpStatus: entry.httpStatus,
        docs: fields.docs,
      }
    })
  return `${JSON.stringify({ package: catalog.owner, errors }, null, 2)}\n`
}

/**
 * Plans every page as data: the index, the report and one page per code. It reads nothing and writes nothing.
 * @param {typeof IPC_ERRORS} [catalog] - the catalog to document.
 * @returns {{ path: string, text: string }[]} the files, sorted by path, with `/` as the separator.
 */
export function planPages(catalog = IPC_ERRORS) {
  const pages = new Map([
    ["ERRORS.md", getIndexText(catalog)],
    ["errors.json", reportText(catalog)],
    ...Object.keys(catalog.errors).map((code) => [
      `${catalog.namespace}.${code}.md`,
      getPageText(code, catalog.errors[code], catalog),
    ]),
  ])
  return [...pages.keys()].sort().map((file) => ({ path: file, text: pages.get(file) }))
}

/**
 * Compares the pages in `directory` with the planned ones.
 * @param {string} directory - the pages folder.
 * @param {{ path: string, text: string }[]} planned - what the pages should hold.
 * @returns {string[]} one line per page that is missing, stale or extra; empty when they match.
 */
export function getPageDrift(directory, planned) {
  const drift = []
  for (const file of planned) {
    const target = path.join(directory, file.path)
    if (!existsSync(target)) drift.push(`missing ${file.path}`)
    else if (readFileSync(target, "utf8") !== file.text) drift.push(`stale ${file.path}`)
  }
  const wanted = new Set(planned.map((file) => file.path))
  const present = existsSync(directory) ? readdirSync(directory) : []
  for (const name of present) if (!wanted.has(name)) drift.push(`extra ${name}`)
  return drift.sort()
}

/**
 * Writes the planned pages and removes the pages of codes that no longer exist.
 * @param {string} directory - the pages folder.
 * @param {{ path: string, text: string }[]} planned - what the pages should hold.
 * @returns {string[]} the names written or removed.
 */
export function writePages(directory, planned) {
  mkdirSync(directory, { recursive: true })
  const touched = []
  for (const line of getPageDrift(directory, planned)) {
    const [kind, name] = line.split(" ")
    if (kind === "extra") rmSync(path.join(directory, name))
    touched.push(name)
  }
  for (const file of planned) writeFileAtomic(path.join(directory, file.path), file.text)
  return touched
}

/**
 * The command's body.
 * @param {readonly string[]} argv - `--check` or `--write`.
 * @param {string} cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io - where output goes.
 * @returns {number} the process exit code: 0 when done or current, 1 when pages are stale, 2 for a bad argument.
 */
export function run(argv, cwd, io) {
  const mode = argv[0]
  if (argv.length !== 1 || (mode !== "--check" && mode !== "--write")) {
    io.writeError("Usage: node scripts/errors/render.mjs --check | --write\n")
    return 2
  }
  const directory = path.join(cwd, PAGES_DIRECTORY)
  const planned = planPages()
  if (mode === "--write") {
    const touched = writePages(directory, planned)
    io.writeOut(
      `[errors] ${String(planned.length)} pages written; ${String(touched.length)} changed.\n`,
    )
    return 0
  }
  const drift = getPageDrift(directory, planned)
  if (drift.length > 0) {
    io.writeError(
      `[errors] ${PAGES_DIRECTORY}/ is out of date:\n${drift.map((line) => `- ${line}`).join("\n")}\nRun \`npm run errors:render\` and commit the result.\n`,
    )
    return 1
  }
  io.writeOut(`[errors] ${String(planned.length)} pages match the catalog.\n`)
  return 0
}

// Stryker disable all: the process entry point, exercised by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
  process.exitCode = run(process.argv.slice(2), root, {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  })
}
// Stryker restore all
