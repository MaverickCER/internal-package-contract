// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function patchInterop(text: string): string | undefined
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
