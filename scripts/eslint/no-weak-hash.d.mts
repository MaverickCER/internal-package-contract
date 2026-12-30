// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { Rule } from "eslint"

export const WEAK_ALGORITHMS: readonly string[]
export const WEAK_PACKAGES: readonly string[]
export function getIsWeakAlgorithm(name: string): boolean
export const NO_WEAK_HASH: Rule.RuleModule
