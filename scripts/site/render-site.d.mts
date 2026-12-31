// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function renderFiles(input: {
  site: Record<string, unknown>
  pkg: { name: string; version: string; license?: string }
  outDir: string
  legal?: readonly import("./render.mjs").LegalEntry[]
}): Promise<{ name: string; text: string }[]>
export function getLegalEntries(
  cwd: string,
  pkg: Record<string, unknown>,
): import("./render.mjs").LegalEntry[]
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): Promise<number>
