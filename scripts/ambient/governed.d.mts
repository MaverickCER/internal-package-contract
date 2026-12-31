// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface GovernedEntry {
  file: string
  lines?: [number, number]
  marker?: string
  capability: string
  target: string
  reason: string
}
export const MIN_REASON: number
export function getReasonProblem(reason: unknown): string | undefined
export function normalizeGoverned(
  raw: unknown,
  capabilities: readonly string[],
): { entries: GovernedEntry[]; problems: string[] }
export function getMarkerSpans(
  text: string,
  marker: string,
): { spans: [number, number][]; problem?: string }
export function getEntrySpans(
  entry: GovernedEntry,
  text: string,
): { spans: [number, number][]; problem?: string }
