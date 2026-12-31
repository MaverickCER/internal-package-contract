// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Item {
  id: string
  state: "ok" | "todo" | "manual"
  what: string
  fix?: string
}
export function diagnose(input: {
  cwd: string
  packageRoot: string
  git?: (args: string[]) => string | undefined
}): Promise<Item[]>
export function renderReport(items: Item[]): string
export function run(options: {
  argv: readonly string[]
  cwd: string
  packageRoot: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
}): Promise<number>
