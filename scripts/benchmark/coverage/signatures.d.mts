// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getLiteralKeys(literal: string): string[]
export function getKeysOf(
  type: string,
  declared: Map<string, object>,
  owners?: Set<string>,
): string[]
export function getParametersOf(list: string): { name: string; type: string }[]
export function getSignaturesOf(
  packages: object[],
  declarations?: string[],
): Map<string, { paths: string[]; multiInput: boolean }>
export function getSignaturesOfTargets(
  targets: { model: object; declaration?: string }[],
): Map<string, { paths: string[]; multiInput: boolean }>
