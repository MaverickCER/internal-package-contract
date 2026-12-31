// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getColorEnabled(env: NodeJS.ProcessEnv, stream?: { isTTY?: boolean }): boolean
export function getPainter(
  env: NodeJS.ProcessEnv,
  stream?: { isTTY?: boolean },
): (kind: "pass" | "fail" | "skipped" | "note", text: string) => string
