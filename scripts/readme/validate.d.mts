// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const REQUIRED_SECTIONS: readonly string[]
export const MAX_LINES: number
export const REQUIRED_BADGES: readonly { label: string; pattern: RegExp }[]
export function validateReadme(markdown: string): string[]
