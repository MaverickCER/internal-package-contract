// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function run(options: {
  argv: readonly string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: { format?: (paths: string[]) => void; spawn?: (...args: unknown[]) => unknown }
}): number
