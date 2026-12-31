// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function scanProse(cwd: string):
  | {
      ok: true
      files: number
      findings: { file: string; line: number }[]
      words?: { file: string; line: number; kind: "history" | "legal" }[]
    }
  | { ok: false; error: string }
