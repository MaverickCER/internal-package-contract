// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The day arithmetic and remediation frames shared by `SecurityDeps`, `SecurityDevDeps` and
 * `BuiltChunks`. It holds no check, so each of those imports it and no check imports another.
 */

export type Severity = "info" | "low" | "moderate" | "high" | "critical" | "unknown"

/**
 * The days after an advisory's publication within which a waivable finding is remediated, by
 * severity: the template SECURITY.md's table. `critical` is never waivable, so it has none;
 * `unknown` takes the strictest waivable frame.
 */
export const REMEDIATION_DAYS: Readonly<Record<Exclude<Severity, "critical">, number>> =
  Object.freeze({
    high: 14,
    moderate: 30,
    low: 90,
    info: 90,
    unknown: 14,
  })

/**
 * Whether `value` is a real calendar day written `YYYY-MM-DD`: it reads back unchanged from a date at that day's
 * midnight, which nothing else does (not `2026-1-05`, `2026-02-30` or a value that is no string).
 * @internal Shared by checks/security-deps.ts, checks/security-dev-deps.ts and checks/built-chunks.ts.
 */
export function getIsRealDay(value: unknown): boolean {
  const parsed = new Date(`${String(value)}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/**
 * The last day a record accepts its finding: the advisory's publication day plus the frame of its
 * severity, as `YYYY-MM-DD`.
 * @internal Exported for direct unit coverage.
 */
export function computeRemediationDue(published: string, days: number): string {
  const due = new Date(`${published}T00:00:00Z`)
  due.setUTCDate(due.getUTCDate() + days)
  return due.toISOString().slice(0, 10)
}
