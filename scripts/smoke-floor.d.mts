// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** Loads and runs the packed package from `consumer`; the exit code, 0 when it works. */
export function runSmoke(
  consumer: string | undefined,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): Promise<number>
