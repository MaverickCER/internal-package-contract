// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const REPORT_PATH: string
export const AREAS: readonly { area: string; test: (file: string) => boolean }[]
export function getAreaOf(file: string): string
export function getDefaultBase(cwd: string): string | undefined
export function getChangedFiles(
  cwd: string,
  base: string,
): { path: string; status: string; added: number; removed: number }[]
export function getChangesets(
  cwd: string,
): { package: string; bump: string; summary: string; file: string }[]
export function getExceptionChanges(
  cwd: string,
  base: string,
): { registry: string; id: string; justification: string; change: "added" | "removed" }[]
export function getNewDecisions(cwd: string, base: string): { file: string; title: string }[]
export function getDependencyChanges(
  cwd: string,
  base: string,
): { name: string; field: string; from: string | undefined; to: string | undefined }[]
export function getContractChecks(
  cwd: string,
): { id: string; outcome: string; rationale: string }[] | undefined
export interface ChangeFacts {
  package: string
  version: string | undefined
  base: string
  head: string
  files: { path: string; status: string; added: number; removed: number }[]
  changesets: { package: string; bump: string; summary: string; file: string }[]
  exceptions: { registry: string; id: string; justification: string; change: "added" | "removed" }[]
  decisions: { file: string; title: string }[]
  dependencies: { name: string; field: string; from: string | undefined; to: string | undefined }[]
  checks: { id: string; outcome: string; rationale: string }[] | undefined
  /** What the last run said about the public API and the CLI surface. */
  contracts?: { check: string; outcome: string; text: string }[]
  benchmarks?: {
    suite: string
    group: string
    tier: string
    from: number
    to: number
    percent: number
    spreadMs: number | undefined
  }[]
  sizes?: { label: string; gzipBytes: number; budget: number; before: number | undefined }[]
  managed?: { path: string; status: string }[]
}
export function collect(cwd: string, base: string): ChangeFacts
