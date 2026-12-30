// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface GovernedSpan {
  file: string
  span: string
  capability: string
  target: string
  reason: string
  hits: string[]
}
export interface StaleSpan {
  file: string
  span: string
  capability: string
  problem: string
  fix: string
}
export function getNpmPack(cwd: string, into: string): string
export function inspectAmbient(input: {
  cwd: string
  tarball?: string
  pack?: (cwd: string, into: string) => string
}): {
  state: "exempt" | "misconfigured" | "unpacked" | "clean" | "violations"
  problems?: string[]
  message?: string
  checked?: number
  violations?: { file: string; capability: string; hit: string }[]
  governed?: GovernedSpan[]
  stale?: StaleSpan[]
  exempt?: Record<string, string[]>
}
