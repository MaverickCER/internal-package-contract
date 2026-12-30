// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { execFileSync } from "node:child_process"

export const MANIFEST_FIELDS: string[]
export function compareRelease(input: {
  published: readonly { name: string; content: Buffer }[]
  tagged: (file: string) => Buffer | undefined
  built: readonly string[]
}): { problems: string[]; compared: number; built: number }
/** `execute` runs one command; a test passes its own. */
export function getRealSources(cwd: string, execute?: typeof execFileSync): Sources
export interface Sources {
  published: (
    name: string,
    version: string,
  ) => { name: string; content: Buffer }[] | { error: string }
  tagged: (tag: string) => ((file: string) => Buffer | undefined) | { error: string }
}
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  sources?: Sources
}): number
