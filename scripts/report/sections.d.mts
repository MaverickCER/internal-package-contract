// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const SIZE_SUMMARY: "coverage/size-summary.json"
export function getContractDiffs(
  checks: { id: string; outcome: string; rationale: string }[] | undefined,
): { check: string; outcome: string; text: string }[]
export function getBenchmarkMovement(
  cwd: string,
  base: string,
): {
  suite: string
  group: string
  tier: string
  from: number
  to: number
  percent: number
  spreadMs: number | undefined
}[]
export function bundleSizes(
  cwd: string,
  base: string,
): { label: string; gzipBytes: number; budget: number; before: number | undefined }[]
export function getManagedChanges(
  files: { path: string; status: string }[],
): { path: string; status: string }[]
