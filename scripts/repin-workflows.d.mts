// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getRepinWorkflowText(
  text: string,
  dependency: string,
  sha: string,
  ref: string,
): { text: string; changed: number }
export function getRepinWorkflows(
  dir: string,
  dependency: string,
  sha: string,
  ref: string,
): string[]
export function run(
  argv: readonly string[],
  dir: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
