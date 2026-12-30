// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const LOG_MODES: string[]
export const OPTION_KEYS: string[]
export const CI_SERVICES: string[]
export const DEFAULT_LOGS: "failing"
export function parseRunOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
): { json: boolean; changed: boolean; logs: "all" | "failing" | "off" }
export function parseFormat(argv: readonly string[]): "json" | "sarif" | "junit" | undefined
