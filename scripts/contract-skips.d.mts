// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Omitted {
  id: string
  why: string
  enable: string
}
export function getOmittedChecks(input: {
  argv: readonly string[]
  available: readonly string[]
  selected: readonly string[] | undefined
  changedReason?: string
}): Omitted[]
export function renderOmitted(omitted: readonly Omitted[]): string
