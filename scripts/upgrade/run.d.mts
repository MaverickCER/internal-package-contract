// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function run(options: {
  argv: readonly string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: {
    spawn?: (command: string, args: string[], cwd: string) => number | null
    lookup?: (version: string) => string | undefined
    rename?: (cwd: string) => { changed: string[] } | { error: string }
  }
}): number
export function runCommand(
  command: string,
  args: string[],
  where: string,
  spawn?: (
    command: string,
    args: string[],
    options: object,
  ) => { status: number | null; error?: unknown },
): number | null
export function getKeepsSkill(cwd: string): boolean
export function getTypedTierStep(cwd: string): string | undefined
