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
    github?: import("../github/ruleset.mjs").GhClient
  }
}): number
export function captureCommand(
  command: string,
  args: string[],
  where: string,
  timeout?: number,
): { status: number; stdout: string }
export function getLatestTag(
  capture: (command: string, args: string[], cwd: string) => { status: number; stdout: string },
  cwd: string,
): string | undefined
