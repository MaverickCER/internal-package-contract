// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface ToolIo {
  writeOut: (text: string) => void
  writeError: (text: string) => void
}
export const TOOLS: Readonly<
  Record<
    string,
    {
      run: (argv: readonly string[], cwd: string, io: ToolIo) => number | Promise<number>
      summary: string
    }
  >
>
export function run(argv: readonly string[], cwd: string, io: ToolIo): Promise<number>
