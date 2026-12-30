// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const DEFERRED_CHECK: "SecuritySocket"
export function planPhases(
  available: readonly string[],
  requested: readonly string[] | undefined,
): { first: readonly string[]; deferred: string | undefined }
