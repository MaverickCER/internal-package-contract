// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: {
    client?: import("../github/ruleset.mjs").GhClient
    resolve?: () => { owner: string; repo: string } | undefined
  }
}): number
