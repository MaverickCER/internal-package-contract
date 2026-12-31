// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getShardSpecOf(env: Record<string, string | undefined>): string | undefined
export function mutateGlobsOf(config: { mutate?: readonly string[] } | undefined): readonly string[]
export function expandMutate(cwd: string, patterns: readonly string[]): string[]
export function getFileOfTarget(target: string): string
export function getFilesOfTargets(targets: readonly string[]): string[]
export function getShardMutation(run: {
  spec: string
  files: readonly string[]
  sizeOf: (target: string) => number
}): { skip: false; args: string[]; key: string }
export function loadStrykerConfig(
  cwd: string,
  candidates: readonly string[],
  fallback: string | undefined,
): Promise<{ mutate?: readonly string[] } | undefined>
