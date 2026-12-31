// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export type SetList = { list: unknown[]; file: string }
export type SetFlag = { value: boolean; file: string }
export type Effective = {
  plugin?: SetList
  blockTags?: SetList
  projectDocuments?: SetList
  modifierTags?: SetList
  excludeInternal?: SetFlag
}
export type ReadContext = { name: (file: string) => string; root: string }
export const MARKDOWN_CONFIG: string
export const MARKDOWN_PLUGIN: string
export const MARKDOWN_OPTIONS: Readonly<Record<string, string | boolean>> & {
  readonly excludeInternal: true
}
export const HTML_ONLY_PLUGINS: readonly string[]
export function getIsHtmlOnly(entry: unknown): boolean
export function getReal(file: string): string
export function resolveFrom(spec: string, from: string): string | undefined
export function getEffective(
  file: string,
  open: string[],
  problems: string[],
  context: ReadContext,
): Effective
export function getMarkdownPlugins(
  typedocJson: string,
  open: string[],
  problems: string[],
  context: ReadContext,
): unknown[]
export function getMarkdownOptions(typedocJson: string): Record<string, unknown>
