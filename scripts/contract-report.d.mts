// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const NOT_EVALUATED_ACCEPTED: "Not evaluated (accepted by"
export const NOT_EVALUATED_UNEXCEPTED: "Not evaluated (no exception recorded"
export const NOT_VERIFIED: "Not verified ("
export type ResultClass =
  "pass" | "warn" | "unverified" | "not-evaluated" | "unexcepted" | "fail" | "skipped"
export interface PolicyResultLike {
  outcome: string
  rationale: string
}
export interface ContractReport {
  version: 1
  generatedAt: string
  strict: boolean
  passed: boolean
  counts: Record<ResultClass, number>
  /** Failing checks that did not decide the exit code; present only when there are some. */
  advisory?: string[]
  /** Checks the selection left out, each with why and what runs it; present only when there are some. */
  omitted?: { id: string; why: string; enable: string }[]
  /** The exception inventory the run adds before it renders the summary and writes report.json. */
  exceptions?: import("./exceptions-inventory.mjs").Inventory
  totalDurationMs: number
  checks: {
    id: string
    outcome: string
    class: ResultClass
    rationale: string
    durationMs: number
  }[]
}
export function classifyResult(result: PolicyResultLike): ResultClass
export function mergeEvidence(
  documents: readonly { startedAt: string; completedAt: string; checks: Record<string, unknown> }[],
): {
  version: 1
  startedAt: string
  completedAt: string
  durationMs: number
  checks: Record<string, unknown>
}
export function buildReport(input: {
  results: Record<string, PolicyResultLike>
  evidenceChecks: Record<string, { durationMs: number }>
  skipped: readonly string[]
  strict: boolean
  generatedAt: string
  omitted?: readonly { id: string; why: string; enable: string }[]
  advisory?: readonly string[]
  unpromoted?: readonly string[]
}): ContractReport
export function renderMarkdown(report: ContractReport, options?: { title?: string }): string
export function writeReportFiles(
  dir: string,
  documents: { evidence: unknown; report: ContractReport; markdown: string },
): void
