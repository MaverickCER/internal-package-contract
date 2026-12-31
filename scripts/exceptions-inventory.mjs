#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// "What rules are we breaking on purpose, and why?" answered once, across every exception registry.
//
//   internal-package-contract exceptions [--json]
//
// It reads every `.repo-contract/exceptions/*.json` and reports, per registry, how many records it holds and how
// they break down by `exceptionType`. It also counts the records still in the legacy `version: 1` shape (which
// cannot say what rule is broken or when to revisit it), the expired ones and the incomplete ones. A file that cannot be read is
// listed as unreadable, never thrown: the check that owns that registry fails on it. The inventory decides nothing.
// The same inventory is attached to the contract's `report.json` and shown in its step summary.

import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { getIsEntryPoint } from "./entry-point.mjs"

/** Where a repository keeps its exception registries. */
export const REGISTRY_DIR = ".repo-contract/exceptions"

const V2_FIELDS = [
  "ruleBroken",
  "attempted",
  "constraint",
  "whyPreferable",
  "residualRisk",
  "revisitWhen",
]

/** @param {unknown} value @returns {boolean} */
function getBlank(value) {
  return typeof value !== "string" || value.trim() === ""
}

/**
 * @param {unknown} record
 * @param {Date} now
 * @returns {{ type: string, legacy: boolean, expired: boolean, incomplete: boolean }}
 */
function describeRecord(record, now) {
  const flat = typeof record === "object" && record !== null ? record : {}
  const legacy = flat.version !== 2
  const type =
    typeof flat.exceptionType === "string" && flat.exceptionType !== ""
      ? flat.exceptionType
      : "(untyped)"
  const expired =
    typeof flat.expires === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(flat.expires) &&
    flat.expires < now.toISOString().slice(0, 10)
  const incomplete =
    getBlank(flat.justification) || (!legacy && V2_FIELDS.some((key) => getBlank(flat[key])))
  return { type, legacy, expired, incomplete }
}

/**
 * @param {readonly { name: string, records: readonly unknown[] }[]} registries
 * @param {Date} [now]
 */
export function summarizeRegistries(registries, now = new Date()) {
  const summaries = registries.map(({ name, records }) => {
    // Keyed by each record's own type, so it has no prototype a type such as `__proto__` could reach.
    /** @type {Record<string, number>} */
    const byType = Object.create(null)
    let legacy = 0
    let expired = 0
    let incomplete = 0
    for (const record of records) {
      const described = describeRecord(record, now)
      byType[described.type] = (byType[described.type] ?? 0) + 1
      if (described.legacy) legacy += 1
      if (described.expired) expired += 1
      if (described.incomplete) incomplete += 1
    }
    return { name, total: records.length, byType, legacy, expired, incomplete }
  })
  return {
    registries: summaries,
    total: summaries.reduce((sum, r) => sum + r.total, 0),
    legacy: summaries.reduce((sum, r) => sum + r.legacy, 0),
    expired: summaries.reduce((sum, r) => sum + r.expired, 0),
    incomplete: summaries.reduce((sum, r) => sum + r.incomplete, 0),
  }
}

/**
 * Reads the registries under `cwd`. An unreadable or malformed file is reported as an `error` row,
 * never thrown: the check that owns that registry fails on it; the inventory just says it is there.
 * @param {string} cwd
 * @param {Date} [now]
 */
export function collectInventory(cwd, now = new Date()) {
  const dir = path.join(cwd, REGISTRY_DIR)
  if (!existsSync(dir)) return summarizeRegistries([], now)
  const registries = []
  const errors = []
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const name = file.replace(/\.json$/, "")
    try {
      const parsed = JSON.parse(readFileSync(path.join(dir, file)).toString())
      const records = Array.isArray(parsed?.exceptions) ? parsed.exceptions : undefined
      if (records === undefined)
        throw new Error('no "exceptions" array. Add an "exceptions" list to the registry file.')
      registries.push({ name, records })
    } catch (error) {
      errors.push({ name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { ...summarizeRegistries(registries, now), errors }
}

/** @param {ReturnType<typeof collectInventory>} inventory */
export function renderInventory(inventory) {
  if (inventory.registries.length === 0 && (inventory.errors ?? []).length === 0) {
    return "No exceptions recorded: nothing in this repository is breaking a rule on purpose.\n"
  }
  const lines = [
    `${String(inventory.total)} exception(s) across ${String(inventory.registries.length)} registr${inventory.registries.length === 1 ? "y" : "ies"}` +
      ` (${String(inventory.legacy)} legacy version 1, ${String(inventory.expired)} expired, ${String(inventory.incomplete)} incomplete).`,
    "",
  ]
  for (const registry of inventory.registries) {
    const types = Object.entries(registry.byType)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([type, count]) => `${type} ${String(count)}`)
      .join(", ")
    lines.push(
      `- ${registry.name}: ${String(registry.total)}${types ? ` (${types})` : ""}` +
        `${registry.legacy > 0 ? `; ${String(registry.legacy)} legacy` : ""}` +
        `${registry.expired > 0 ? `; ${String(registry.expired)} expired` : ""}` +
        `${registry.incomplete > 0 ? `; ${String(registry.incomplete)} incomplete` : ""}`,
    )
  }
  for (const failure of inventory.errors ?? [])
    lines.push(`- ${failure.name}: UNREADABLE: ${failure.error}`)
  return `${lines.join("\n")}\n`
}

/**
 * Prints the inventory.
 * @param {readonly string[]} argv - the arguments after the subcommand (`--json` for machine output).
 * @param {string} cwd
 * @param {{ write(text: string): unknown }} out
 */
export function runInventory(argv, cwd, out) {
  const inventory = collectInventory(cwd)
  out.write(
    argv.includes("--json")
      ? `${JSON.stringify(inventory, null, 2)}\n`
      : renderInventory(inventory),
  )
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  runInventory(process.argv.slice(2), process.cwd(), process.stdout)
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, LogicalOperator, MethodExpression
