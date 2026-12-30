// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getImportsOf(cwd: string, test: string): string[]
export function getTargetsOf(cwd: string, base: string): string[]
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  seams: {
    spawn: (args: string[], cwd: string) => number | null
    mutatePatterns: (cwd: string) => Promise<string[]>
    baseOf: (cwd: string) => string | undefined
  }
}): Promise<number>
