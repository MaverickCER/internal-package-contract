// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** The most words `hero.lede` and `hero.support` hold together. */
export const MAX_HERO_WORDS: number
/** The most commands `install.commands` holds. */
export const MAX_INSTALL_COMMANDS: number
/** The most words a sentence of the brief holds. */
export const MAX_BRIEF_SENTENCE_WORDS: number
/** The fewest characters a guarantee's `scope` holds. */
export const MIN_SCOPE_CHARS: number
export function getWordCount(text: string): number
export function validateSite(
  site: Record<string, unknown>,
  pkg: { name: string; version: string },
): string[]
export const SITE_KEYS: string[]
