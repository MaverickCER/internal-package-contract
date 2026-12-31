// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract skill`: writes a package's agent skill from docs/skill.json and the package's own
// facts. With `--check` it says whether what is written is current.
//
// A problem in docs/skill.json (inspect.mjs) exits 1 and writes nothing. `--check` exits 1 naming the stale
// files; without it only the stale files are rewritten. The `AgentSkill` check reads the same inspection
// through scripts/check-agent-skill.mjs, not this command.

import { mkdirSync } from "node:fs"
import path from "node:path"

import { readFacts } from "./facts.mjs"
import { inspectSkill } from "./inspect.mjs"
import { getRawLink } from "./render.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

const USAGE = "Usage: internal-package-contract skill [--check]\n"

/**
 * @param {string[]} argv - the arguments after the command.
 * @param {string} cwd - the package.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {number} the exit code.
 */
export function run(argv, cwd, io) {
  const [first, ...rest] = argv
  if (rest.length > 0 || (first !== undefined && first !== "--check")) {
    io.writeError(`skill: unknown argument ${String(rest[0] ?? first)}.\n${USAGE}`)
    return 1
  }
  const report = inspectSkill(cwd)
  for (const note of report.notes) io.writeOut(`[skill] note: ${note}.\n`)
  if (report.problems.length > 0) {
    io.writeError(`[skill] ${report.problems.map((problem) => `- ${problem}`).join("\n")}\n`)
    return 1
  }
  if (first === "--check") {
    if (report.stale.length > 0) {
      io.writeError(
        `[skill] stale: ${report.stale.join(", ")}. Run \`npx internal-package-contract skill\` and commit the result.\n`,
      )
      return 1
    }
    io.writeOut(`[skill] current: ${String(report.words)} of ${String(report.budget)} words.\n`)
    return 0
  }
  for (const [file, text] of Object.entries(report.files)) {
    if (!report.stale.includes(file)) continue
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    writeFileAtomic(path.join(cwd, file), text)
    io.writeOut(`[skill] wrote ${file}\n`)
  }
  const facts = readFacts(cwd)
  io.writeOut(
    `[skill] ${String(report.words)} of ${String(report.budget)} words. Give an agent: ${getRawLink(facts.repository, facts.name)}\n`,
  )
  return 0
}
