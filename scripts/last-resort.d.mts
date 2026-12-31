// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare const ISSUES_URL: string
export declare function getLastResortMessage(error: unknown): string
export declare function installLastResort(
  proc: {
    on: (event: string, listener: (error: unknown) => void) => unknown
    exit: (code: number) => void
    env?: Record<string, string | undefined>
  },
  write?: (text: string) => void,
): (error: unknown) => void
