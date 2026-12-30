// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getPublishedEntries(exportsMap: Record<string, unknown>): string[]
export function getSpecifier(name: string, key: string): string
export function getTierHeader(version: unknown): string
export function getEntryPointRows(
  pkg: { name: string; version?: string; exports?: Record<string, unknown> },
  surface: unknown,
): { problems: string[]; rows: string[][] }
export function getToTable(rows: string[][]): string
