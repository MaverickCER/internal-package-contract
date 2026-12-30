// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function listFiles(dir: string): string[]
export function compareReports(
  committed: string,
  fresh: string,
): { committed: string[]; added: string[]; removed: string[]; changed: string[] }
export function generateReport(
  root: string,
  into: string,
  seams?: {
    spawn?: (...args: never[]) => { status: number | null; signal?: string | null; error?: Error }
    getBin?: (root: string) => string
  },
): { problem?: string }
export function run(options: {
  argv: readonly string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: { generate?: (cwd: string, into: string) => { problem?: string } | void }
}): number
