// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function checkDocs(checksDir: string): Map<string, { file: string; comment: string }>
export function run(
  argv: readonly string[],
  packageRoot: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
