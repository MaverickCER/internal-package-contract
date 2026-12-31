// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getCoverageColor(pct: number): string
export function getSizeColor(gz: number, max: number): string
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
