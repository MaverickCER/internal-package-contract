// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function parseArguments(
  args: readonly string[],
):
  | { ok: true; total: number; out: string; entries: { shard: number; path: string }[] }
  | { ok: false; error: string }
export function run(
  args: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
