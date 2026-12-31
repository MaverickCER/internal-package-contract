// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { GhClient } from "../github/ruleset.mjs"

export function getCommentBody(report: string): string
export function parseComments(stdout: string): { id: number; body: string }[]
export type CommentPlan =
  | { ok: false; error: string }
  | {
      ok: true
      action: "create" | "update" | "none"
      method?: string
      endpoint?: string
      body: string
    }
export function planComment(input: {
  client: GhClient
  owner: string
  repo: string
  pullRequest: number
  report: string
}): CommentPlan
export function applyComment(
  plan: CommentPlan,
  client: GhClient,
  options?: { dryRun?: boolean },
): { ok: boolean; message: string }
