// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function escapeXml(text: string, options?: { attribute?: boolean }): string
export function renderJunit(
  report: {
    checks: readonly { id: string; class: string; rationale: string; durationMs: number }[]
    strict: boolean
    advisory?: readonly string[]
    generatedAt: string
    totalDurationMs: number
  },
  options: { title: string },
): string
