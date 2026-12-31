// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const PRESET_RULE: string
export const PATTERN_RULE: string
export function getSecretRuleProblems(own: unknown): string[]
export function withBundledPatterns(
  own: unknown,
  bundled: unknown,
): { rules: { id: string; rules?: unknown[]; options?: Record<string, unknown> }[] }
