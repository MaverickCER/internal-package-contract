// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const SOURCE_FILE: RegExp
export const GENERATED: string[]
export function getCandidates(from: string, specifier: string): string[]
export function getUntrackedImports(input: {
  files: Record<string, string>
  tracked: ReadonlySet<string>
  existsOnDisk: (file: string) => boolean
}): { file: string; specifier: string; target: string }[]
