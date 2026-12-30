// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function run(options: {
  argv: readonly string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks: {
    packageRoot: string
    spawn?: (command: string, args: string[], cwd: string) => number | null
    capture?: (command: string, args: string[], cwd: string) => { status: number; stdout: string }
  }
}): number
