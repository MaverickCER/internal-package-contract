// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Region {
  name: string
  start: number
  end: number
}
export function findRegions(text: string): {
  regions: Region[]
  problems: { line: number; message: string }[]
}
export function replaceRegions(
  text: string,
  regions: Region[],
  render: (name: string) => string,
  eol?: string,
): string
export function getLineEnding(text: string): "\r\n" | "\n"
