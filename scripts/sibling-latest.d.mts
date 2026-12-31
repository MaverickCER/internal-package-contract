// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { createGuard } from "./network-guard.mjs"
export const DEFAULT_REGISTRY: "https://registry.npmjs.org"
export function getDistTagsUrl(registry: string, name: string): string
export function getIsRegistryUrl(registry: string): boolean
export function getLatestVersions(input: {
  readonly names: readonly string[]
  readonly registry: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly release: boolean
  readonly cwd: string
  readonly getNow: () => number
  readonly fetch?: typeof fetch | undefined
  readonly guard?: ReturnType<typeof createGuard> | undefined
}): Promise<{
  latest: Record<string, string>
  missing: { name: string; reason: string }[]
  unanswered: { name: string; reason: string }[]
  cached: number
  oldestFetchedAt: number | undefined
}>
