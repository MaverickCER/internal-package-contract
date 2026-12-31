// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const BUDGET_MS: 10000
export function getSecretScanArguments(cwd: string, packageRoot: string): string[]
export function getStepsFor(
  cwd: string,
  packageRoot: string,
): { name: string; accepts: (file: string) => boolean; command: string; args: string[] }[]
export function getBinDirectories(cwd: string): string[]
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks: {
    packageRoot: string
    staged?: (cwd: string) => string[]
    exec?: (
      command: string,
      args: string[],
      cwd: string,
    ) => { status: number | null; stdout: string; stderr: string }
    getNow?: () => number
  }
}): number
