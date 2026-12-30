// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const LLMS_FILE: string
export function linkSections(
  readme: string,
): { heading: string; links: { name: string; target: string; notes?: string }[] }[]
export function getLlmsFile(
  pkg: unknown,
  readme: string | undefined,
): { problems: string[]; text: string }
