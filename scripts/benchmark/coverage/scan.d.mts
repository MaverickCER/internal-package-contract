// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { CoverageFinding } from "./findings.mjs"
export const API_CONTRACT_DIR: string
export function readApi(cwd: string): { targets: { model: object; declaration?: string }[] }
export const DECLARATION_MARK: string
export const DECLARATION_TIMEOUT_MS: number
export function getUnmeasuredSuites(cwd: string): string[]
export function getPackageName(text: string): string
export function getDeclaredCoverage(
  cwd: string,
  suite: string,
  timeoutMs?: number,
): { coverage: { benchmarks?: object[]; notBenchmarked?: object } } | { error: string }
export function scanCoverage(cwd: string): {
  state: "no-api" | "no-coverage" | "checked"
  suites: string[]
  functions: number
  findings: (CoverageFinding | { kind: "unloadable"; function: string; message: string })[]
  stale: string[]
}
