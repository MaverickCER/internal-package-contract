// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const REPORT_DIR: string
export function getIsCi(env: NodeJS.ProcessEnv): boolean
export function getIsStrict(argv: readonly string[], env: NodeJS.ProcessEnv): boolean
export function cleanUp(
  cwd: string,
  created: { coverage: boolean; reports: boolean; sandbox?: boolean },
): void
export function runContract(input: {
  runRepoContract: (
    config: never,
    options?: { checks: readonly string[] },
  ) => Promise<{ evidence: unknown; verdict: unknown }>
  config: { checks: Record<string, unknown> }
  cwd: string
  title: string
  argv?: readonly string[]
  env?: NodeJS.ProcessEnv
  /** Where the results go. `isTTY` decides colour, with NO_COLOR and FORCE_COLOR (scripts/contract-color.mjs). */
  out?: { write(text: string): unknown; isTTY?: boolean }
  err?: { write(text: string): unknown }
  prepare?: (input: { cwd: string; out: { write(text: string): unknown } }) => void
  changed?: (cwd: string) => string[] | undefined
  scope?: (input: {
    argv: readonly string[]
    env: NodeJS.ProcessEnv
    cwd: string
  }) => Promise<import("./affected-scope.mjs").ScopeDocument>
}): Promise<{ passed: boolean }>
export function processTrouble(evidence: { status: string; exitCode: number | null }): string
export function getResultText(id: string, rationale: string): string
