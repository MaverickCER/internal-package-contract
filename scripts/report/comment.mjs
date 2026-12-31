// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The change report as one comment on a pull request, kept current in place. The comment opens with a marker line,
// so the next run finds it and edits it rather than adding another. Every call to GitHub goes through the client the
// caller passes in (`{ gh(args, input?) }`, see scripts/github/ruleset.mjs); a plan only reads, and `dryRun` sends
// nothing.

import { MARKER } from "./render.mjs"

/** @param {string} report @returns {string} what the comment holds: the marker, then the report. */
export const getCommentBody = (report) => `${MARKER}\n${report}`

/**
 * @param {string} stdout - `gh api` output with a `--jq` that prints one `{ id, body }` object per line.
 * @returns {{ id: number, body: string }[]} the comments, in the order GitHub listed them.
 */
export function parseComments(stdout) {
  return stdout.split("\n").flatMap((line) => {
    try {
      const { id, body } = JSON.parse(line)
      return typeof id === "number" && typeof body === "string" ? [{ id, body }] : []
    } catch {
      // A line that is not a comment, such as the empty one after the last.
      return []
    }
  })
}

/**
 * Finds the report's comment and works out what to send. Only reads.
 * @param {object} input
 * @param {import("../github/ruleset.mjs").GhClient} input.client
 * @param {string} input.owner
 * @param {string} input.repo
 * @param {number} input.pullRequest
 * @param {string} input.report - the report, as `render` makes it.
 * @returns {{ ok: false, error: string } | { ok: true, action: "create" | "update" | "none", method?: string, endpoint?: string, body: string }}
 */
export function planComment({ client, owner, repo, pullRequest, report }) {
  const body = getCommentBody(report)
  const listed = client.gh([
    "api",
    `repos/${owner}/${repo}/issues/${String(pullRequest)}/comments`,
    "--paginate",
    "--jq",
    ".[] | {id: .id, body: .body}",
  ])
  if (listed.status !== 0) {
    return {
      ok: false,
      error: `could not list the comments on ${owner}/${repo}#${String(pullRequest)}: ${listed.stderr.trim()}. Check that gh is signed in and that the pull request number is right.`,
    }
  }
  const existing = parseComments(listed.stdout).find((comment) => comment.body.startsWith(MARKER))
  if (existing === undefined) {
    return {
      ok: true,
      action: "create",
      method: "POST",
      endpoint: `repos/${owner}/${repo}/issues/${String(pullRequest)}/comments`,
      body,
    }
  }
  if (existing.body === body) return { ok: true, action: "none", body }
  return {
    ok: true,
    action: "update",
    method: "PATCH",
    endpoint: `repos/${owner}/${repo}/issues/comments/${String(existing.id)}`,
    body,
  }
}

/**
 * @param {ReturnType<typeof planComment>} plan - what {@link planComment} returned.
 * @param {import("../github/ruleset.mjs").GhClient} client
 * @param {{ dryRun?: boolean }} [options] - with `dryRun`, nothing is sent.
 * @returns {{ ok: boolean, message: string }} one line for the user.
 */
export function applyComment(plan, client, { dryRun = false } = {}) {
  if (!plan.ok) return { ok: false, message: plan.error }
  if (plan.action === "none")
    return { ok: true, message: "the pull request comment is already current." }
  const verb =
    plan.action === "create"
      ? "post the report as a new comment"
      : "update the existing report comment"
  if (dryRun) {
    return {
      ok: true,
      message: `dry run, nothing sent: would ${verb}. Request ${String(plan.method)} ${String(plan.endpoint)}, ${String(plan.body.length)} characters.`,
    }
  }
  const sent = client.gh(
    ["api", "-X", String(plan.method), String(plan.endpoint), "--input", "-"],
    JSON.stringify({ body: plan.body }),
  )
  return sent.status === 0
    ? {
        ok: true,
        message: `${plan.action === "create" ? "posted" : "updated"} the report comment.`,
      }
    : { ok: false, message: `could not ${verb}: ${sent.stderr.trim()}` }
}
