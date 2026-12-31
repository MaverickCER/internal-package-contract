#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `AmbientCapabilities` check (see checks/ambient-capabilities.ts). Reads the tarball
// npm would publish, through scripts/ambient/inspect.mjs, and prints one JSON envelope with the state and
// the violations. What is forbidden is written in package.json under
// "internal-package-contract"."ambientCapabilities" (see scripts/ambient/scan.mjs). `tool ambient`
// shares the same inspection, so the two cannot disagree.
//
//   node check-ambient-capabilities.mjs [--tarball <file.tgz>]
//
// Without `--tarball` it packs the package in the working directory. The policy decides the verdict.

import { inspectAmbient } from "./ambient/inspect.mjs"

const ARGV = process.argv.slice(2)
const FLAG = ARGV.indexOf("--tarball")
const TARBALL = FLAG === -1 ? undefined : ARGV[FLAG + 1]

process.stdout.write(
  JSON.stringify({ ok: true, ...inspectAmbient({ cwd: process.cwd(), tarball: TARBALL }) }),
)
