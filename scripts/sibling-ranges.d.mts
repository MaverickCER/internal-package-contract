// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const DEFAULT_SIBLINGS: readonly string[]
export function getIsSibling(name: string, siblings?: readonly string[]): boolean
export function getRangeAdmits(range: string, version: string): boolean | undefined
export function getSiblingNames(packageJson: string, siblings?: readonly string[]): string[]
export function getSiblingRangeProblems(
  packageJson: string,
  latest: Readonly<Record<string, string | undefined>>,
  options?: { readonly siblings?: readonly string[]; readonly unanswered?: ReadonlySet<string> },
): string[]
