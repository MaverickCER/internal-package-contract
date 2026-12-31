// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const METRICS_SCHEMA_VERSION: number
export function countChecks(root: string): { standard: number; optional: number }
export function countExceptions(root: string): {
  inForce: number
  registries: Record<string, number>
}
export function getFirstTryRate(
  runs: readonly {
    name?: string
    conclusion: string | null
    created_at: string
    pull_requests?: readonly { number: number }[]
  }[],
  options: { workflow: string; since: string },
): { pullRequests: number; green: number; rate: number | null }
export function releaseDownloads(
  releases: readonly { tag_name: string; assets?: readonly { download_count: number }[] }[],
): { releases: number; downloads: number }
export function buildEntry(parts: {
  date: string
  commit: string
  checks: object
  exceptions: object
  firstTryCi: object
  adoption: object
}): { schemaVersion: number; date: string } & Record<string, unknown>
export function appendLine(history: string, entry: { date: string }): string
