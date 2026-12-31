// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { GovernedEntry } from "./governed.mjs"
export interface AmbientConfig {
  child_process?: string[]
  fs?: string[]
  env?: string[]
  forbiddenDependencies?: string[]
  governedText?: GovernedEntry[]
}
export interface AmbientViolation {
  file: string
  capability: string
  hit: string
}
export interface AmbientHit {
  hit: string
  line: number
}
export function findHits(text: string, capability: "child_process" | "fs" | "env"): AmbientHit[]
export const CAPABILITIES: Readonly<Record<"child_process" | "fs" | "env", object>>
export const DEFAULT_CONFIG: Readonly<Required<AmbientConfig>>
export function normalizeConfig(raw: unknown): { config: AmbientConfig; problems: string[] }
export function getExemptFiles(
  manifest: { bin?: unknown; exports?: Record<string, unknown> },
  entries: readonly string[],
): Set<string>
export function scanFiles(input: {
  files: { name: string; content: Buffer }[]
  manifest: {
    bin?: unknown
    exports?: Record<string, unknown>
    dependencies?: Record<string, string>
  }
  config: AmbientConfig
}): {
  violations: AmbientViolation[]
  governed: {
    file: string
    span: string
    capability: string
    target: string
    reason: string
    hits: string[]
  }[]
  stale: { file: string; span: string; capability: string; problem: string; fix: string }[]
  exempt: Record<string, string[]>
  checked: number
}
