// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getMinimumNodeVersion(range: unknown): string | undefined
export function getHasNodeFloorJob(text: string): boolean
export function getTestedVersions(text: string): string[]
export function judgeEngineMatrix(
  manifest: { engines?: { node?: unknown } },
  workflows: readonly string[],
): {
  state: "ok" | "no-engines" | "unreadable" | "untested"
  minimum?: string
  tested?: string[]
  nodeFloorJob?: boolean
}
