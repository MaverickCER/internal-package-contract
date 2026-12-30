// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export type SourceScan =
  | { readonly state: "none" }
  | {
      readonly state: "checked"
      readonly files: number
      readonly typed: boolean
      readonly excused: number
      readonly problems: readonly string[]
    }
export function scanSource(cwd: string): Promise<SourceScan>
