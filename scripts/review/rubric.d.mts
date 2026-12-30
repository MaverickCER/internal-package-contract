// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Dimension {
  id: string
  title: string
  question: string
  checks: readonly string[]
  judge: string
}
export const RUBRIC: readonly Dimension[]
export function reviewChecklistRegion(): { problems: string[]; markdown: string }
