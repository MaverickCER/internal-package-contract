// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { renderJunit } from "./contract-junit.mjs"
import type { renderSarif } from "./contract-sarif.mjs"

/** The contract report every format renders: what both SARIF and JUnit read from it. */
export type FormatReport = Parameters<typeof renderSarif>[0] & Parameters<typeof renderJunit>[0]
export const FORMATS: readonly ["json", "sarif", "junit"]
export type Format = (typeof FORMATS)[number]
export function renderFormat(
  format: Format,
  report: FormatReport,
  context: { title: string },
): string
export function writeFormatFiles(
  dir: string,
  report: FormatReport,
  context: { title: string },
): void
