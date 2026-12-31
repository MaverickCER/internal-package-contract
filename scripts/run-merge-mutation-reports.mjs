#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for merging the reports of a sharded mutation run (scripts/mutation/merge.mjs).
import { run } from "./mutation/merge.mjs"

process.exitCode = run(process.argv.slice(2), process.cwd(), {
  writeOut: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
})
