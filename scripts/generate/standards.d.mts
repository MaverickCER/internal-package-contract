// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getStandardsRegion(
  surface: unknown,
  exists: (file: string) => boolean,
): { problems: string[]; markdown: string }
