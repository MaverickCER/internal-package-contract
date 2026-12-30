// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const LOCKFILES: readonly (readonly [string, string])[]
export const SUPPORTED: Readonly<Record<string, { run: string }>>
export function getLockfilesIn(cwd: string): { manager: string; lockfile: string | undefined }[]
export function detectPackageManager(
  cwd: string,
): { ok: true; manager: string; lockfile: string | undefined } | { ok: false; message: string }
export function getScriptFor(manager: string, script: string): string
