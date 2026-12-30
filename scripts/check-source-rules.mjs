// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Prints, as JSON, what `src/` breaks of the rules a library's source must pass (source-rules-scan.mjs). The `SourceRules`
// check reads it.
import { scanSource } from "./source-rules-scan.mjs"

const REPORT = await scanSource(process.cwd()).then(
  (value) => ({ ok: true, ...value }),
  (/** @type {Error} */ error) => ({ ok: false, error: error.message }),
)
process.stdout.write(JSON.stringify(REPORT))
