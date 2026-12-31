// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The process entry point of the secret scan (secret-scan.mjs).
//
// Usage: node run-secretlint.mjs [--output <report>] [--secretlintrc <config>] [file ...]
//   --output        write the JSON report there and exit 0 once every file is read; the check judges the report.
//                   Without it, findings are printed and any finding exits 1.
//   --secretlintrc  the package's own config.
import { runSecretlint } from "./secret-scan.mjs"

process.exitCode = await runSecretlint(process.argv.slice(2), process.cwd(), (text) => {
  process.stderr.write(text)
})
