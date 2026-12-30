// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getSlugOf(title: string): string
export function getNextNumber(names: string[]): number
export function renderAdr(number: number, title: string): string
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
