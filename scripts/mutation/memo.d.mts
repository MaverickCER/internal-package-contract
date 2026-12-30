// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const MEMO_DIRECTORY: string
export function getInputsHash(cwd: string, node?: string, narrowing?: string): string
export function recall(cwd: string, hash: string, env: Record<string, string | undefined>): boolean
export function remember(cwd: string, hash: string, status: number | null): void
