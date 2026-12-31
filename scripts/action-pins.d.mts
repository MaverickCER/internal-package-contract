// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface ActionPin {
  name: string
  ref: string
  version: string | undefined
  file: string
}
export function getActionPins(workflows: readonly { file: string; text: string }[]): ActionPin[]
export function getLookupReleases(
  names: readonly string[],
  gh: (args: string[]) => { status: number | null; stdout: string; stderr: string },
): {
  registry: Record<string, { latest: string; time: Record<string, string> }>
  none: string[]
  failed: string[]
}
export function getActionProblems(input: {
  pins: readonly ActionPin[]
  registry: Readonly<Record<string, { latest: string; time: Readonly<Record<string, string>> }>>
  declined: readonly { name: string; major: number }[]
  now: number
}): string[]
export function getUnjudgedActions(pins: readonly ActionPin[], none: readonly string[]): string[]
