// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { ESLint, Linter } from "eslint"

export const IPC_PLUGIN: ESLint.Plugin
export const COMMENT_RULE: Linter.RuleEntry
export const NOT_SOURCE: readonly string[]
export function createSourceConfig(root: string, isTyped: boolean): Linter.Config[]
