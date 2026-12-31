// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The branch ruleset `init --github` writes, as a plan first and a write second. Every call to GitHub goes
// through a client the caller passes in: `gh api` in a real run, a stub in a test, so nothing here opens a
// connection by itself. A plan only reads. A write happens in `applyRulesetPlan`, and `dryRun` there
// prints what would be sent and sends nothing.
//
// A client is `{ gh(args, input?) }`, where `args` follow `gh` (for example `["api", "repos/o/r/rulesets"]`) and
// the result is `{ status, stdout, stderr }`. `createGhClient` is the real one.

import { sync as spawnSync } from "cross-spawn"
import { QUERY_LIMIT_MS } from "../command-limits.mjs"
import {
  REQUIRED_STATUS_CHECK_CONTEXT,
  mergeRequiredRules,
  resolveOwnerRepo,
  getRulesetCoversBranch,
} from "../github-repo.mjs"

/** The name of the ruleset `init` creates when none guards the default branch. */
export const RULESET_NAME = "protect-default-branch"

/**
 * @param {string} cwd - the repository the `gh` calls run in.
 * @param {number} [timeout] - how long one call may run, in milliseconds; `QUERY_LIMIT_MS` unless given.
 * @returns {import("./ruleset.mjs").GhClient} the client that runs the `gh` CLI. A call stopped at its limit has
 *   status `null` and an stderr that says so and what to do next.
 */
export function createGhClient(cwd, timeout = QUERY_LIMIT_MS) {
  return {
    gh: (args, input) => {
      const result = spawnSync("gh", args, {
        cwd,
        encoding: "utf8",
        timeout,
        input,
      })
      if (result.error?.code !== "ETIMEDOUT") return result
      return {
        status: null,
        stdout: "",
        stderr: `\`gh ${args.join(" ")}\` was stopped after ${String(timeout / 1000)} s without an answer. Check that GitHub is reachable, then run the command again`,
      }
    },
  }
}

/** @param {string} text @returns {unknown} the parsed JSON, or `undefined` for text that is not JSON. */
function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    // Not JSON: the caller goes on as if GitHub had answered nothing.
  }
  return undefined
}

/**
 * @param {import("./ruleset.mjs").GhClient} client - how to reach GitHub.
 * @param {string} endpoint - the repository's rulesets.
 * @param {{ id: number, target: string }[]} summaries - the rulesets GitHub lists there.
 * @param {string} branch - the default branch.
 * @returns the first branch ruleset that can be read and covers `branch`, in full, or undefined.
 */
function findRuleset(client, endpoint, summaries, branch) {
  for (const { id, target } of summaries) {
    if (target !== "branch") continue
    const detail = client.gh(["api", `${endpoint}/${String(id)}`])
    if (detail.status !== 0) continue
    const ruleset = parseJson(detail.stdout)
    if (ruleset !== undefined && getRulesetCoversBranch(ruleset, branch)) return ruleset
  }
  return undefined
}

/**
 * Reads the repository and works out what the ruleset on its default branch needs. Nothing is written.
 * @param {object} input
 * @param {import("./ruleset.mjs").GhClient} input.client - how to reach GitHub.
 * @param {string} input.cwd - the repository.
 * @param {() => { owner: string, repo: string } | undefined} [input.resolve] - which repository `origin` names.
 * @returns {import("./ruleset.mjs").RulesetPlan}
 */
export function planRuleset({ client, cwd, resolve = () => resolveOwnerRepo(cwd) }) {
  if (client.gh(["--version"]).status !== 0) {
    return { ok: false, skipped: "GitHub branch protection (gh CLI not found)" }
  }
  if (client.gh(["auth", "status"]).status !== 0) {
    return {
      ok: false,
      skipped: "GitHub branch protection (gh CLI not authenticated; run `gh auth login`)",
    }
  }
  const ownerRepo = resolve()
  if (!ownerRepo) {
    return {
      ok: false,
      skipped: "GitHub branch protection (origin remote is not a recognizable GitHub URL)",
    }
  }
  const { owner, repo } = ownerRepo
  const branch = client.gh(["api", `repos/${owner}/${repo}`, "--jq", ".default_branch"])
  if (branch.status !== 0) {
    return {
      ok: false,
      skipped: `GitHub branch protection (could not read repos/${owner}/${repo}: ${branch.stderr.trim()})`,
    }
  }
  const defaultBranch = branch.stdout.trim()
  const list = client.gh(["api", `repos/${owner}/${repo}/rulesets`])
  if (list.status !== 0) {
    return {
      ok: false,
      skipped: `GitHub branch protection (could not list rulesets: ${list.stderr.trim()})`,
    }
  }
  // Any enforcement state, not just "active": a disabled ruleset already aimed at the branch is reactivated in
  // place, since a second one would shadow it.
  const summaries = parseJson(list.stdout)
  const existing = Array.isArray(summaries)
    ? findRuleset(client, `repos/${owner}/${repo}/rulesets`, summaries, defaultBranch)
    : undefined
  const { rules, changes } = mergeRequiredRules(existing?.rules ?? [])
  const active = existing?.enforcement === "active"
  if (existing && changes.length === 0 && active) {
    return {
      ok: true,
      owner,
      repo,
      defaultBranch,
      action: "none",
      changes,
      summary: `GitHub branch protection (${owner}/${repo}#${defaultBranch} already requires deletion, force-push and PR protection, the ${REQUIRED_STATUS_CHECK_CONTEXT} check, and resolved review threads)`,
    }
  }
  if (existing) {
    return {
      ok: true,
      owner,
      repo,
      defaultBranch,
      action: "update",
      endpoint: `repos/${owner}/${repo}/rulesets/${String(existing.id)}`,
      body: { enforcement: "active", rules },
      changes: [...changes, ...(active ? [] : ["reactivate it"])],
      summary: [...changes, ...(active ? [] : ["reactivated it"])].join(", "),
    }
  }
  return {
    ok: true,
    owner,
    repo,
    defaultBranch,
    action: "create",
    endpoint: `repos/${owner}/${repo}/rulesets`,
    body: {
      name: RULESET_NAME,
      target: "branch",
      enforcement: "active",
      conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
      rules,
    },
    changes,
    summary: "",
  }
}

/**
 * Sends the plan, or says what it would send.
 * @param {import("./ruleset.mjs").RulesetPlan} plan - what {@link planRuleset} returned.
 * @param {import("./ruleset.mjs").GhClient} client - how to reach GitHub.
 * @param {{ dryRun?: boolean }} [options] - with `dryRun`, no write is sent and the result says what would be.
 * @returns {{ done: string } | { skipped: string }} one line for the init report.
 */
export function applyRulesetPlan(plan, client, { dryRun = false } = {}) {
  if (!plan.ok) return { skipped: plan.skipped }
  const { owner, repo, defaultBranch } = plan
  if (plan.action === "none") return { skipped: plan.summary }
  const target = `${owner}/${repo}#${defaultBranch}`
  if (dryRun) {
    const what =
      plan.action === "create"
        ? `create the ${RULESET_NAME} ruleset on ${target}: ${plan.changes.join(", ")}`
        : `update the ruleset on ${target}: ${plan.changes.join(", ")}`
    return {
      done: `GitHub branch protection (dry run, nothing sent): would ${what}. Request ${plan.action === "create" ? "POST" : "PUT"} ${plan.endpoint}: ${JSON.stringify(plan.body)}`,
    }
  }
  // GitHub's ruleset update is PUT, and it replaces `rules` whole, which is why the plan starts from the existing rules.
  const method = plan.action === "create" ? "POST" : "PUT"
  const sent = client.gh(
    ["api", "-X", method, plan.endpoint, "--input", "-"],
    JSON.stringify(plan.body),
  )
  if (sent.status !== 0) {
    return {
      skipped: `GitHub branch protection (${plan.action === "create" ? "creating a ruleset" : "updating the ruleset"} failed: ${sent.stderr.trim()})`,
    }
  }
  return {
    done:
      plan.action === "create"
        ? `GitHub branch protection: created a ruleset on ${target} (deletion, force-push, PR-required, the ${REQUIRED_STATUS_CHECK_CONTEXT} check, resolved review threads)`
        : `GitHub branch protection: ${plan.summary} on ${owner}/${repo}#${defaultBranch}'s existing ruleset`,
  }
}

/**
 * What `init --github --dry-run` prints about the ruleset: the plan, read from GitHub, and the request that would
 * be sent. Nothing is sent.
 * @param {import("./ruleset.mjs").GhClient} client - how to reach GitHub.
 * @param {string} cwd - the repository.
 * @param {() => { owner: string, repo: string } | undefined} [resolve] - which repository `origin` names.
 * @returns {string} one line.
 */
export function describeRulesetDryRun(client, cwd, resolve) {
  const outcome = applyRulesetPlan(planRuleset({ client, cwd, resolve }), client, { dryRun: true })
  return "done" in outcome ? outcome.done : outcome.skipped
}
