// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Which pages the `Accessibility` check scans.
//
// Scanning only the landing pages said nothing about the pages most likely to fail. Those are the generated
// benchmark history, with its charts, and each kind of API reference page. So a clean run was not evidence of
// a conforming site. This picks two kinds of page from whatever a repository has built under `docs/`:
//
//   - Every top-level `docs/*.html` and every `docs/<dir>/index.html` (the site, the API landing page,
//     the benchmark history, any other section's landing page).
//   - One representative page from each subdirectory of `docs/api/`. TypeDoc renders every symbol of a kind
//     with the same template, so one page of each kind covers the template without scanning them all.
//
// A `docs/api/` with no `index.html` is a broken generator run. It throws, which fails the check. Every page on the
// list is scanned, however many there are; check-accessibility.mjs runs `PAGES_AT_ONCE` of them together.

import { readdir, stat } from "node:fs/promises"
import { join } from "node:path"

/** The most pages scanned at the same time. pa11y starts a Chrome for each scan, so this caps the Chromes too. */
export const PAGES_AT_ONCE = 4

/**
 * Maps every item with at most `limit` calls of `fn` running at once, each result in its item's place. The first call
 * that throws rejects the whole map; calls already started run to their end.
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} limit - how many calls may run together, 1 or more.
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function mapWithLimit(items, limit, fn) {
  /** @type {R[]} */
  const results = []
  // One iterator that every worker takes its next item from, so each item is taken once and every worker ends.
  const waiting = items.entries()
  const getWorker = async () => {
    for (const [index, item] of waiting) results[index] = await fn(item)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, getWorker))
  return results
}

/** @param {string} path @returns {Promise<boolean>} */
async function getIsDirectory(path) {
  const stats = await stat(path).catch(() => undefined)
  return stats?.isDirectory() === true
}

/** @param {string} dir @returns {Promise<string[]>} entry names, sorted; empty when unreadable. */
async function list(dir) {
  try {
    return (await readdir(dir)).sort()
  } catch {
    // Stryker disable next-line ArrayDeclaration: an unreadable folder holds no page, and the stand-in name the mutant puts here matches nothing
    return []
  }
}

/**
 * @param {string} docsDir - the repository's `docs` directory.
 * @returns {Promise<string[]>} absolute paths of the pages to scan.
 * @throws {Error} when `docs/api/` exists but has no landing page (the generator's output is broken).
 */
export async function resolvePages(docsDir) {
  const pages = []
  const entries = await list(docsDir)
  for (const entry of entries) {
    const full = join(docsDir, entry)
    if (entry.endsWith(".html")) pages.push(full)
    // A file is "unreadable" as a directory, which `list` reports as empty.
    else if ((await list(full)).includes("index.html")) pages.push(join(full, "index.html"))
  }

  const apiDir = join(docsDir, "api")
  if (await getIsDirectory(apiDir)) {
    if (!pages.includes(join(apiDir, "index.html"))) {
      throw new Error(
        `docs/api/ exists but the expected landing page ${join(apiDir, "index.html")} does not; check the API-doc generator's own output configuration. Run the generator again and fix its output setting so it writes index.html.`,
      )
    }
    for (const kind of await list(apiDir)) {
      // A page directly under api/ (the module index, say) is its own template.
      if (kind.endsWith(".html")) pages.push(join(apiDir, kind))
      const kindDir = join(apiDir, kind)
      const names = (await list(kindDir)).filter((name) => name.endsWith(".html"))
      const first = names.find((name) => name !== "index.html") ?? names[0]
      if (first !== undefined) pages.push(join(kindDir, first))
    }
  }
  return [...new Set(pages)]
}
