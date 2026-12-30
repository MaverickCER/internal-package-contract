// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const BUDGETS_PATH: string
export interface Budget {
  label: string
  file: string
  maxGzipBytes: number
}
export function loadBudgets(cwd: string): Promise<Budget[]>
/** Thrown when the bundler cannot read the built files; `problems` names each file and why. */
export class BundleError extends Error {
  readonly problems: readonly string[]
  constructor(problems: readonly string[])
}
export function measure(
  cwd: string,
  budgets: Budget[],
): Promise<
  (Budget & { gzipBytes: number | null; files: number; lazyGzipBytes: number; lazyFiles: number })[]
>
export function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): Promise<number>
