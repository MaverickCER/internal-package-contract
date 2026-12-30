// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { RulesetRule } from "../github-repo.mjs"

export const RULESET_NAME: "protect-default-branch"
export interface GhResult {
  status: number | null
  stdout: string
  stderr: string
}
export interface GhClient {
  gh: (args: string[], input?: string) => GhResult
}
export type RulesetPlan =
  | { ok: false; skipped: string }
  | {
      ok: true
      owner: string
      repo: string
      defaultBranch: string
      action: "none" | "create" | "update"
      endpoint?: string
      body?: { enforcement: string; rules: RulesetRule[]; [key: string]: unknown }
      changes: string[]
      summary: string
    }
export function createGhClient(cwd: string, timeout?: number): GhClient
export function planRuleset(input: {
  client: GhClient
  cwd: string
  resolve?: () => { owner: string; repo: string } | undefined
}): RulesetPlan
export function applyRulesetPlan(
  plan: RulesetPlan,
  client: GhClient,
  options?: { dryRun?: boolean },
): { done: string } | { skipped: string }
export function describeRulesetDryRun(
  client: GhClient,
  cwd: string,
  resolve?: () => { owner: string; repo: string } | undefined,
): string
