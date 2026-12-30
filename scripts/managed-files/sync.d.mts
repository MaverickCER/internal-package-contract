// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getUnifiedDiff(wanted: string, have: string): string
export function run(options: {
  argv: readonly string[]
  cwd: string
  packageRoot: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  copies?: readonly { name: string }[]
  findTagCommit?: (version: string) => string | undefined
}): number
