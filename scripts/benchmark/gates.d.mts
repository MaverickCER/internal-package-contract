// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Finding {
  level: "fail" | "warn" | "note"
  kind:
    | "complexity"
    | "complexity-undetermined"
    | "complexity-gain"
    | "normalized-overhead"
    | "environment"
  message: string
}
export interface Gates {
  complexity: boolean
  normalizedOverheadMaxIncreasePercent: {
    millisecondScale: number
    microsecondScale: number
    microscaleBelowMs: number
  }
  noiseFloorBaselineMs: number
}
export const DEFAULT_GATES: Gates
export function resolveGates(
  overrides?: Partial<Omit<Gates, "normalizedOverheadMaxIncreasePercent">> & {
    normalizedOverheadMaxIncreasePercent?: Partial<Gates["normalizedOverheadMaxIncreasePercent"]>
  },
): Gates
export function getComplexityFindings(current: object | undefined): Finding[]
export function getUndeterminedFindings(current: object | undefined): Finding[]
export function getComplexityGainFindings(input: {
  suite: string
  release: object | null | undefined
  current: object | undefined
  records: readonly Record<string, unknown>[]
  now: Date
}): Finding[]
export function getOverheadFindings(
  current: object | undefined,
  references: { name: string; results: object | null | undefined; sameMachine?: boolean }[],
  gates: Gates,
): Finding[]
export function getEnvironmentNotes(
  previous: object | null | undefined,
  current: object | undefined,
): Finding[]
export function evaluateGates(input: {
  previous?: object | null
  release?: object | null
  sameMachineMain?: object | null | undefined
  current?: object
  gates?: object
  exceptions?: { suite: string; records: readonly Record<string, unknown>[]; now: Date }
}): Finding[]
