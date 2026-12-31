// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `GeneratedRegions` check (see checks/generated-regions.ts). Runs `generate
// --check` in this process (scripts/generate/run.mjs) with its output captured. Prints one JSON
// envelope. The state is `absent` when no document marks a region, and `current` when every region
// matches its sources. Otherwise it is `problem`, with what the command said. The policy decides
// the verdict.

import { run } from "./generate/run.mjs"

const CWD = process.cwd()
const MESSAGES = []
const NOTES = []
const CODE = await run({
  argv: ["--check"],
  cwd: CWD,
  io: {
    writeOut: (text) => NOTES.push(text.trim()),
    writeError: (text) => MESSAGES.push(text.trim()),
  },
})
process.stdout.write(
  JSON.stringify(
    CODE === 0
      ? {
          ok: true,
          state: NOTES.some((note) => note.includes("no generated regions")) ? "absent" : "current",
        }
      : { ok: true, state: "problem", message: MESSAGES.join("\n") },
  ),
)
