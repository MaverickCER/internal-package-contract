// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { Rule } from "eslint"

export function createReader(context: Rule.RuleContext): {
  getText: (node: unknown) => string | undefined
  getKey: (node: unknown) => string | undefined
}
export function createSpecifierListeners(
  context: Rule.RuleContext,
  visit: (node: Rule.Node, specifier: string) => void,
): Rule.RuleListener
