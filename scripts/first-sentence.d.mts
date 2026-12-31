// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const MAX_FIRST_SENTENCE_WORDS: number
export function getFirstSentenceOf(text: string): string
export function getWordsIn(text: string): number
export function getFirstSentenceProblems(label: string, text: unknown): string[]
export function getBoldLeadOf(markdown: string): string | undefined
