// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Sibling {
  id: string
  npm: string | null
  repository: string
  label: string
  summary: string
  aliases: readonly string[]
}
export const ECOSYSTEM_CATALOG: readonly Sibling[]
