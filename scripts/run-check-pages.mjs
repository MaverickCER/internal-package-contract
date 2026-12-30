// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The command behind `npm run docs:checks` and `npm run docs:checks:check`: writes, or compares, the pages of every
// check (scripts/documentation/check-pages.mjs). A process entry point only: the logic is tested in test/check-pages.test.ts.
import { mkdirSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { comparePages, renderCheckPages } from "./documentation/check-pages.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CHECK = process.argv.includes("--check")
const PAGES = await renderCheckPages(ROOT)
const { missing, stale, orphans } = comparePages(ROOT, PAGES)
const CHANGED = [...missing, ...stale, ...orphans]
if (CHECK) {
  if (CHANGED.length > 0) {
    console.error(`Out of date: ${CHANGED.join(", ")}. Run: npm run docs:checks`)
    process.exitCode = 1
  } else console.log("The check pages match the doc comments of the checks.")
} else {
  for (const file of [...missing, ...stale]) {
    mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true })
    writeFileAtomic(path.join(ROOT, file), PAGES.get(file) ?? "")
  }
  // A page for a check that does not exist is removed, so the folder holds exactly the pages the checks produce.
  for (const file of orphans) rmSync(path.join(ROOT, file))
  console.log(`Wrote the check pages (${String(CHANGED.length)} files changed).`)
}
