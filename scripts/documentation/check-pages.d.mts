// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const PRESETS: Record<string, { reads: string; fails: string }>
export function getDocParagraphs(source: string): string[]
export function listChecks(
  root: string,
): { id: string; file: string | undefined; optional: boolean; script: string | undefined }[]
export function describeCheck(
  check: { id: string; file: string | undefined; optional: boolean; script: string | undefined },
  root: string,
): { summary: string; sections: Record<string, string>; more: string[] }
export function renderCheckPages(root: string): Promise<Map<string, string>>
export function comparePages(
  root: string,
  pages: Map<string, string>,
): { missing: string[]; stale: string[]; orphans: string[] }
