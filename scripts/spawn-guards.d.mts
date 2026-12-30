// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const BASE_NEXT: string
export const FILE_NEXT: string
export function getIsScriptName(value: unknown): boolean
export function getIsRepository(owner: unknown, repository: unknown): boolean
export function getIsRepositorySlug(slug: unknown): boolean
export function getIsGitRef(value: unknown): boolean
export function getIsTarballName(value: unknown): boolean
export function getIsEntryPointName(value: unknown): boolean
export function getIsPlainFileArgument(name: unknown): boolean
export function getRefusal(problem: string, next: string): string
