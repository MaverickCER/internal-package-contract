#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the mutation badge (scripts/badges/mutation-badge.mjs): reads a Stryker report and writes the badge JSON.
import { run } from "./badges/mutation-badge.mjs"

process.exitCode = run(process.argv.slice(2), process.cwd(), {
  writeOut: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
})
