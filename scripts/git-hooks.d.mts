// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getIsCi(env: Readonly<Record<string, string | undefined>>): boolean
export function getHooksStatus(input: {
  ci: boolean
  inRepo: boolean
  configured: string | undefined
  queued?: string | undefined
  bundled: string
  realpath: (path: string) => string
}): "ci" | "not-a-repo" | "installed" | "missing" | "queue-path-missing" | "queue-path-other"
