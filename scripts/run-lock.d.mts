// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const LOCK_PATH: string
export const DEFAULT_WAIT_MINUTES: number
export const RELEASE_SIGNALS: readonly ["SIGINT", "SIGTERM", "SIGHUP"]
export function createLockFile(file: string, body: string): boolean
export function lockWaitMinutes(
  argv: readonly string[],
  env: Record<string, string | undefined>,
): number
export function acquireRunLock(
  cwd: string,
  options?: {
    waitMinutes?: number
    pollMs?: number
    say?: (line: string) => void
    now?: () => number
  },
): Promise<() => void>
