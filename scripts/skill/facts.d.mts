// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface SkillFile {
  when?: string
  purpose?: string
  notFor?: string
  example?: { file: string; lines?: number[] }
  rules?: string[]
  behavior?: string[]
  mistakes?: { wrong: string; right: string }[]
  verify?: string[]
  references?: { when: string; path: string }[]
  next?: { skill: string; when: string }[]
  budget?: number
}
export interface ApiMember {
  name: string
  kind: string
  tag: string
  signature: string
}
export interface SkillEntry {
  specifier: string
  purpose: string
  tier: string
  api: ApiMember[]
}
export interface SkillFacts {
  name: string
  version: string
  description: string
  repository: string
  entries: SkillEntry[]
  problems: string[]
  skill: SkillFile | undefined
}
export const SKILL_FILE: string
export function getBaselineFolder(
  subpath: string,
  aliases: Record<string, string> | undefined,
): string
export function readFacts(cwd: string): SkillFacts | undefined
export function getSignatureOf(member: { excerptTokens: { text: string }[] }): string
export function getExportedNames(text: string): Map<string, string>
export function getPublicNames(
  cwd: string,
  model: { folder: string; which: "baseline" | "current"; members: { name: unknown }[] },
): { names: Map<string, string>; problems: string[] }
