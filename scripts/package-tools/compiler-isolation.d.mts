// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const COMPILER_MARKERS: readonly string[]
export function getEntryFiles(entry: unknown): string[]
export function getSpecifiers(source: string): string[]
export function getLoadsComputedName(source: string): boolean
export function getClosure(start: string): { files: Map<string, string>; external: Set<string> }
export function inspectIsolation(
  root: string,
  pkg: { bin?: string | Record<string, string>; exports: Record<string, unknown> },
): { problems: string[]; clients: number }
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
