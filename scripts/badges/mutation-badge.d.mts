// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getMutationScore(report: {
  files?: Record<string, { mutants?: { status: string }[] }>
}): number | undefined
export function getMutationBadge(percent: number): {
  schemaVersion: 1
  label: string
  message: string
  color: string
}
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
export function getMutationDetails(
  report: { files?: Record<string, { mutants?: { status: string }[] }> },
  percent: number,
): {
  schemaVersion: 1
  headline: { value: number; statistic: string; of: string; meaning: string }
  detected: number
  applicable: number
  byStatus: Record<string, number>
}
export function getDetailsPathOf(badge: string): string
