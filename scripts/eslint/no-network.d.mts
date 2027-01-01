// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { Rule } from "eslint"

export const NETWORK_MODULES: readonly string[]
export const NETWORK_PACKAGES: readonly string[]
export const NETWORK_GLOBALS: readonly string[]
export const QUIET_NAVIGATOR_MEMBERS: readonly string[]
export function getModuleOf(specifier: string): string
export const NO_NETWORK: Rule.RuleModule
