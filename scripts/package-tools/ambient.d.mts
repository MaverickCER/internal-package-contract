// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function run(options: {
  argv: readonly string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: { inspect?: (input: { cwd: string; tarball?: string | undefined }) => object }
}): number
