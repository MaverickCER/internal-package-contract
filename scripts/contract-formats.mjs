// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The machine-readable renderings of a contract run's report, beyond `report.json`.
//
//   reports/contract/report.sarif   SARIF 2.1.0 (scripts/contract-sarif.mjs), for code scanning and editors
//   reports/contract/junit.xml      JUnit XML (scripts/contract-junit.mjs), for CI systems that render test reports
//
// Every run writes both files. `--format <name>` additionally prints one document on stdout and nothing else.

import { readFileSync } from "node:fs"
import path from "node:path"
import { renderJunit } from "./contract-junit.mjs"
import { renderSarif } from "./contract-sarif.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"

/** The names `--format` takes. */
export const FORMATS = ["json", "sarif", "junit"]

/** @returns {string} the version of this package, which is the standard that ran the contract. */
function getToolVersion() {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)).toString())
  return String(manifest.version)
}

/**
 * @param {"json" | "sarif" | "junit"} format
 * @param {any} report - the report document, with the exception inventory when the caller has one.
 * @param {{ title: string }} context
 * @returns {string} the document as it is printed or written, ending in a newline.
 */
export function renderFormat(format, report, { title }) {
  if (format === "sarif")
    return `${JSON.stringify(renderSarif(report, { toolVersion: getToolVersion() }), null, 2)}\n`
  if (format === "junit") return renderJunit(report, { title })
  return `${JSON.stringify(report, null, 2)}\n`
}

/**
 * Writes `report.sarif` and `junit.xml` beside `report.json`.
 * @param {string} dir - the report directory, which already exists.
 * @param {any} report
 * @param {{ title: string }} context
 */
export function writeFormatFiles(dir, report, context) {
  writeFileAtomic(path.join(dir, "report.sarif"), renderFormat("sarif", report, context))
  writeFileAtomic(path.join(dir, "junit.xml"), renderFormat("junit", report, context))
}
