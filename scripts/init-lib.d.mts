// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface InitArgs {
  noGithub?: boolean
  force: boolean
  name?: string
  owner?: string
  description?: string
  errors: string[]
}
export interface InitVars {
  [key: string]: string
  name: string
  repo: string
  owner: string
  description: string
  year: string
  ipcRef: string
  ipcVersion: string
  ipcSha: string
}
export function getInitFlags(argv: readonly string[]): string[]
export function parseInitArgs(argv: readonly string[]): InitArgs
export function validatePackageName(name: string): string | undefined
export function buildVars(input: {
  name: string
  owner: string
  description?: string
  year?: number
  ipcRef?: string
  ipcSha?: string
}): InitVars
export function getShaFromLockfile(lockText: string | undefined): string | undefined
export function buildPinVars(input: { version: string; sha: string | undefined }): {
  ipcRef: string
  ipcVersion: string
  ipcSha: string
}
export function render(text: string, vars: Readonly<Record<string, string>>): string
export function renderJson(text: string, vars: Readonly<Record<string, string>>): string
export function listTemplateFiles(dir: string): string[]
export const RELEASE_REPOSITORY: string
export function getRegistryVersion(lockText: string | undefined): string | undefined
export function tagCommit(
  version: string,
  git?: (args: readonly string[]) => { status: number | null; stdout: string },
): string | undefined
export function releaseCommit(
  lockText: string | undefined,
  lookup?: (version: string) => string | undefined,
): string | undefined
export const SCAFFOLD_FILES: readonly { from: string; to: string; pinned?: boolean }[]
