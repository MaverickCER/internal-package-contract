#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract site`: generates a package's landing page, one-page brief, stylesheet and script
// from `docs/site.json`. Every site then has the same structure, and a fix lands once.
//
//   internal-package-contract site [--content docs/site.json] [--out docs] [--check]
//
// The content is validated first (validate.mjs); content that does not meet the bar exits 1 and writes
// nothing. Output is formatted with the package's own Prettier settings, so `Format` keeps passing. `--check`
// writes nothing and exits 1 naming the stale files. The `LandingPage` check runs `--check` and fails on
// either kind of problem. A package with no `docs/site.json` passes there but is an error here.

import { existsSync, readFileSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { format, resolveConfig } from "prettier"
import { buildManifest, getUniqueExports } from "../documentation/manifest.mjs"
import { renderBrief, renderIndex } from "./render.mjs"
import { validateSite } from "./validate.mjs"
import { writeFileAtomicAsync } from "../write-file-atomic.mjs"
import { getIsEntryPoint } from "../entry-point.mjs"

const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "assets")
const USAGE =
  "Usage: internal-package-contract site [--content docs/site.json] [--out docs] [--check]\n"
const PARSERS = { ".html": "html", ".css": "css", ".js": "babel" }

/**
 * Reads the same API model `documentation.json` is built from: the committed baselines, so the page changes with the
 * shipped documentation. A package with no baseline has no API to index.
 * @param {string} cwd - the package root.
 * @param {Record<string, any>} pkg - its parsed `package.json`.
 * @returns {import("./render.mjs").LegalEntry[]} each export and property with a legal considerations or trade-offs
 *   block, once, under the first entry point that exports it, in the order the entries and exports come.
 */
export function getLegalEntries(cwd, pkg) {
  const { manifest } = buildManifest(cwd, pkg)
  /** @type {import("./render.mjs").LegalEntry[]} */
  const found = []
  /** @param {Record<string, any>} doc @param {string} name @param {string} specifier */
  const add = (doc, name, specifier) => {
    if (doc.legalConsiderations === undefined && doc.tradeoffs === undefined) return
    found.push({
      name,
      specifier,
      ...(doc.legalConsiderations === undefined
        ? {}
        : { legalConsiderations: doc.legalConsiderations }),
      ...(doc.tradeoffs === undefined ? {} : { tradeoffs: doc.tradeoffs }),
    })
  }
  for (const { entry, item } of getUniqueExports(manifest)) {
    add(item, String(item.name), String(entry.specifier))
    item.members?.forEach((/** @type {Record<string, any>} */ member) =>
      add(member, `${String(item.name)}.${String(member.name)}`, String(entry.specifier)),
    )
  }
  return found
}

/**
 * @param {{ site: Record<string, unknown>, pkg: { name: string, version: string, license?: string }, outDir: string, legal?: readonly import("./render.mjs").LegalEntry[] }} input
 * @returns {Promise<{ name: string, text: string }[]>} every generated file, formatted with the package's own Prettier settings.
 */
export async function renderFiles({ site, pkg, outDir, legal = [] }) {
  const raw = [
    ["index.html", renderIndex(site, pkg, legal)],
    ["brief.html", renderBrief(site, pkg)],
    ["styles.css", readFileSync(path.join(ASSETS_DIR, "styles.css"), "utf8")],
    ["script.js", readFileSync(path.join(ASSETS_DIR, "script.js"), "utf8")],
  ]
  return Promise.all(
    raw.map(async ([name, text]) => {
      const file = path.join(outDir, name)
      const options = (await resolveConfig(file)) ?? {}
      return { name, text: await format(text, { ...options, parser: PARSERS[path.extname(name)] }) }
    }),
  )
}

function parseArgs(argv) {
  const args = { content: "docs/site.json", out: "docs", check: false, errors: [] }
  // An iterator, so a flag takes the next argument as its value without an index to advance.
  const items = argv[Symbol.iterator]()
  for (const arg of items) {
    if (arg === "--check") args.check = true
    else if (arg === "--content" || arg === "--out") args[arg.slice(2)] = items.next().value
    else args.errors.push(arg)
  }
  return args
}

/**
 * @param {readonly string[]} argv
 * @param {string} cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {Promise<number>} the exit code.
 */
export async function run(argv, cwd, io) {
  const args = parseArgs(argv)
  if (args.errors.length > 0 || !args.content || !args.out) {
    io.writeError(USAGE)
    return 1
  }
  const contentPath = path.resolve(cwd, args.content)
  if (!existsSync(contentPath)) {
    io.writeError(
      `[site] ${args.content} not found. Create it to describe this package's landing page.\n`,
    )
    return 1
  }
  let site
  try {
    site = JSON.parse(readFileSync(contentPath).toString())
  } catch {
    io.writeError(`[site] ${args.content} is not valid JSON.\n`)
    return 1
  }
  let pkg
  try {
    pkg = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  } catch {
    io.writeError("[site] package.json is missing or is not valid JSON.\n")
    return 1
  }
  const problems = validateSite(site, pkg)
  if (problems.length > 0) {
    io.writeError(
      `[site] ${args.content} does not meet the bar:\n${problems.map((p) => `- ${p}`).join("\n")}\n`,
    )
    return 1
  }

  const outDir = path.resolve(cwd, args.out)
  const files = await renderFiles({ site, pkg, outDir, legal: getLegalEntries(cwd, pkg) })
  if (args.check) {
    const stale = files.filter(({ name }) => {
      const file = path.join(outDir, name)
      return (
        !existsSync(file) || readFileSync(file, "utf8") !== files.find((f) => f.name === name).text
      )
    })
    if (stale.length > 0) {
      io.writeError(
        `[site] ${args.out} is stale: ${stale.map((f) => f.name).join(", ")}. Run \`npx internal-package-contract site\` and commit the result.\n`,
      )
      return 1
    }
    io.writeOut(`[site] ${args.out} is up to date.\n`)
    return 0
  }
  await fs.mkdir(outDir, { recursive: true })
  for (const { name, text } of files) await writeFileAtomicAsync(path.join(outDir, name), text)
  io.writeOut(`[site] wrote ${files.map((f) => f.name).join(", ")} to ${args.out}\n`)
  return 0
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression, ObjectLiteral: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  run(process.argv.slice(2), process.cwd(), {
    writeOut: (text) => process.stdout.write(text),
    writeError: (text) => process.stderr.write(text),
  }).then((code) => {
    process.exitCode = code
  })
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression, ObjectLiteral
