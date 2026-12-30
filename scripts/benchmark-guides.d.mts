// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const GUIDES: readonly string[]
export const CANONICAL_DIR: string
/** The text a package's copy of `guide` holds: the managed marker, then the canonical guide. */
export function getGuideText(guide: string, canonicalDir?: string): string
export function compareGuides(
  cwd: string,
  canonicalDir?: string,
): { applicable: boolean; missing: string[]; differing: string[] }
export function syncGuides(cwd: string, canonicalDir?: string): string[]
export function run(argv: readonly string[], cwd: string, write: (text: string) => void): void
