// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Hand-authored type declarations for render-summary.mjs: see
// ./classify-complexity.d.mts's own doc comment for why these exist.

export interface RenderSummaryOptions {
  readonly examples: readonly string[]
  readonly budgetsPath?: string
  readonly exceptionsPath?: string
  readonly marker?: string
  readonly now?: Date
}

export function renderSummary(options: RenderSummaryOptions): Promise<string>

export interface GateFailure {
  readonly level: "fail"
  readonly kind: string
  readonly message: string
  readonly label: string
}

export function summarize(
  options: RenderSummaryOptions,
): Promise<{ markdown: string; failures: GateFailure[] }>

export interface ParsedArgs {
  examples: string[]
  marker: string
  budgetsPath?: string
  exceptionsPath?: string
  gate?: boolean
  help?: boolean
  /** The first flag given without the value it needs. */
  missing?: string
}
export function parseArgs(argv: readonly string[]): ParsedArgs
export function run(
  argv: readonly string[],
  io: { log: (text: string) => void; error: (text: string) => void },
): Promise<number>
