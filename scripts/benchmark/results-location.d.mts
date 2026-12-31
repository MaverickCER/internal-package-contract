// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const LOCAL_DIRECTORY: string
export const ROOT_SUITE: string
export function getSuiteFile(suite: string, file: string): string
export function getIsCi(env: Record<string, string | undefined>): boolean
export function getDefaultOutput(
  suiteDirectory: string,
  env: Record<string, string | undefined>,
): string
export function getCurrentResults(cwd: string, suite: string): string | undefined
export function getSuiteDirectories(cwd: string): string[]
