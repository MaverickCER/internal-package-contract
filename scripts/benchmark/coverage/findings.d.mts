// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface CoverageFinding {
  kind: "unbenchmarked" | "unaccounted" | "stale"
  function: string
  path?: string
  message: string
}
export function getCoverageFindings(
  signatures: Map<string, { paths: string[]; multiInput: boolean }>,
  benchmarks: {
    suite: string
    benchmark: string
    covers: Record<string, Record<string, string>>
  }[],
  notBenchmarked: Record<string, string>,
): CoverageFinding[]
