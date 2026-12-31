// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const MANIFEST_EXPORT: string
export const MANIFEST_VERSION: number
export const LEGAL_NOTICE: string
export interface DocText {
  summary: string
  remarks?: string
  params: { name: string; text: string }[]
  returns?: string
  examples: { title?: string; language?: string; code: string }[]
  errors: { code: string; message: string }[]
  defaultValue?: string
  deprecated?: string
  legalConsiderations?: string
  tradeoffs?: string
  see: string[]
  throws: string[]
}
export function getProse(text: string): string
export function parseDocComment(comment: string | undefined): DocText
export interface DocumentationManifest {
  schemaVersion: number
  name: string
  version: string
  entries: { specifier: string; purpose?: string; exports: Record<string, unknown>[] }[]
}
export function buildManifest(
  cwd: string,
  pkg: Record<string, unknown>,
  options?: { parameters?: boolean; preferCurrent?: boolean },
): { problems: string[]; manifest?: DocumentationManifest }
export function getUniqueExports(
  manifest: { entries: { specifier: string; exports: Record<string, unknown>[] }[] } | undefined,
): {
  entry: { specifier: string; exports: Record<string, unknown>[] }
  item: Record<string, unknown>
}[]
export function getManifestTarget(pkg: unknown): string | undefined
export function getInsidePackage(file: string): boolean
