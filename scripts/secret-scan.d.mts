// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { sync } from "cross-spawn"
import type { withBundledPatterns } from "./secret-rules.mjs"

export function listRepositoryFiles(cwd: string, spawn?: typeof sync): string[]
export function listPublishedFiles(cwd: string, spawn?: typeof sync): string[]
export function listScannedFiles(cwd: string, names: string[]): string[]
export function getScanConfig(
  cwd: string,
  own: string | undefined,
): Promise<ReturnType<typeof withBundledPatterns>>
export function runSecretlint(
  argv: string[],
  cwd: string,
  print: (text: string) => void,
): Promise<number>
