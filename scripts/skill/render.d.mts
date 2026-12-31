// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { SkillFacts } from "./facts.mjs"
export const DEFAULT_BUDGET: number
export const MAXIMUM_BUDGET: number
export function getShortName(name: string): string
export function getSkillFolder(name: string): string
export function getWordsOf(text: string): number
export function getCell(text: string): string
export function getWhole(text: string): string
export function linkTo(repository: string, file: string, folder?: boolean): string
export function getRawLink(repository: string, name: string): string
export function renderSkill(
  facts: SkillFacts,
  example: { code: string; file: string; language: string } | undefined,
): string
export function getCodeSpan(text: string): string
export function renderApi(facts: SkillFacts): string
