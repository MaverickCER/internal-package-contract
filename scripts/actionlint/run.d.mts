// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { spawnSync } from "node:child_process"
import type { ActionlintAsset } from "./assets.mjs"

export const DEFAULT_CACHE: string
export function runActionlint(
  env: Record<string, string | undefined>,
  args: string[],
  seams?: {
    fetch?: typeof fetch
    assets?: Readonly<Record<string, ActionlintAsset>>
    platform?: string
    arch?: string
    spawn?: typeof spawnSync
    cwd?: string
    searchPlatform?: string
  },
): Promise<number>
