// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getIsProseFile(file: string): boolean
export function getIsGenerated(text: string): boolean
export function getCommentRanges(file: string, text: string): [number, number][]
export function getProseDashLines(file: string, text: string): number[]
export function getIsHistoryFile(file: string): boolean
export function getProseHistoryLines(file: string, text: string): number[]
export function getProseLegalLines(file: string, text: string): number[]
