// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The command behind `npm run asvs:render` and `npm run asvs:check`: writes, or compares, the files the ASVS map
// renders (scripts/asvs/render.mjs). A process entry point only: the logic it calls is tested in test/asvs-render.test.ts.
import path from "node:path"
import { fileURLToPath } from "node:url"

import { renderAll } from "./asvs/render.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CHECK = process.argv.includes("--check")
const { problems, stale } = renderAll({ root: ROOT, write: !CHECK })
if (problems.length > 0) {
  console.error(
    `The Level 1 checks fail, so the Level 1 line is not rendered:\n${problems.join("\n")}`,
  )
}
if (CHECK && stale.length > 0) {
  console.error(`Out of date: ${stale.join(", ")}. Run: npm run asvs:render`)
  process.exitCode = 1
} else if (CHECK) console.log("The ASVS map, the host list and the README block match the JSON.")
else
  console.log(
    `Wrote the ASVS map, the host list and the README (${String(stale.length)} files changed).`,
  )
