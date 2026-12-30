// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const WORKSPACES_REPORT: string
export function getWorkspaceRequest(
  argv: readonly string[],
): { mode: "all" } | { mode: "one"; name: string } | undefined
export function getChildArguments(argv: readonly string[], ids: readonly string[]): string[]
export function spawnContract(input: {
  cwd: string
  args: readonly string[]
  env: NodeJS.ProcessEnv
  json: boolean
  executable: string
}): number
export function runWorkspaces(input: {
  root: string
  argv: readonly string[]
  env: NodeJS.ProcessEnv
  available: readonly string[]
  out: { write: (text: string) => unknown }
  spawn: (input: {
    cwd: string
    args: readonly string[]
    env: NodeJS.ProcessEnv
    json: boolean
  }) => number
  changed?: (root: string) => string[] | undefined
}): { passed: boolean }
