// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { spawnSync } from "node:child_process"

export function releaseSteps(cwd: string): string[]
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  seams: { bin: string; env: Record<string, string | undefined>; spawn?: typeof spawnSync }
}): number
