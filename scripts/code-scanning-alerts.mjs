// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The script behind the `CodeScanning` check (checks/code-scanning.ts).
//
// It reads the repository's open GitHub code-scanning alerts through `gh api`, page by page.
// Locally it uses the developer's own `gh` login, the `origin` remote and the checked-out branch.
// In CI (`CI` or `GITHUB_ACTIONS`) it uses `GH_TOKEN` or `GITHUB_TOKEN`, `GITHUB_REPOSITORY` and
// `GITHUB_REF`. For a pull request that ref is its merge ref. The contract job needs `permissions:
// security-events: read`. Alerts are scoped to that ref. A branch carrying a fix is judged on its
// own analysis; a ref with no analysis yet has none.
//
// It prints one JSON envelope to stdout. `{ ok: true, data: { repo, alerts } }` is what the policy
// judges. `{ ok: true, data: { skipped } }` means scanning is not enabled, or there is no GitHub
// remote. The check records that as `environment:CodeScanning:not-enabled` or `:no-remote`. Without
// a record, that is a warning locally and a failure under `--strict`. `{ ok: false, message, data:
// { kind } }` means the alerts could not be read, and the check fails with the steps to fix it. The
// causes: no token in CI, `gh` not installed, not authenticated, no access, unreadable output, or
// more pages than the safety limit, a request that times out, and a rate limit that outlasts the retries. Each page is
// read through scripts/network-guard.mjs (a limiter for api.github.com, the wait on `Retry-After` and `x-ratelimit-*`,
// a time limit, and a one-day cache keyed by the page and the commit). The script always exits 0.

import { sync as spawnSync } from "cross-spawn"
import path from "node:path"
import { getCweFromTags } from "./cwe-tags.mjs"
import { resolveOwnerRepo } from "./github-repo.mjs"
import { NetworkGuardError, getNetworkContext, runCommand } from "./network-guard.mjs"

const PAGE_SIZE = 100
// A safety valve against a runaway loop, not a limit on the result. Reaching it is reported as a
// failure (`kind: "truncated"`), so a silently cut-off set of alerts is never judged.
const MAX_PAGES = Number(process.env["CODE_SCANNING_MAX_PAGES"]) || 1000

function emit(envelope) {
  process.stdout.write(JSON.stringify(envelope))
}

function getIsCi(env) {
  const ci = env["CI"]
  return (Boolean(ci) && ci !== "false" && ci !== "0") || env["GITHUB_ACTIONS"] === "true"
}

/** One alert, reduced to what the policy needs. */
function flatten(alert) {
  const location = alert.most_recent_instance?.location ?? {}
  return {
    number: alert.number,
    rule: alert.rule?.id ?? "unknown-rule",
    severity: alert.rule?.security_severity_level ?? alert.rule?.severity ?? "unknown",
    path: location.path ?? "",
    line: location.start_line ?? 0,
    tool: alert.tool?.name ?? "unknown",
    message: String(alert.most_recent_instance?.message?.text ?? "").slice(0, 300),
    cwe: getCweFromTags(alert.rule?.tags),
  }
}

/** The branch checked out in `cwd`, or undefined for a detached HEAD or a directory that is not a repository. */
function getCurrentBranch(cwd) {
  const result = spawnSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd, encoding: "utf8" })
  const name = result.status === 0 ? result.stdout.trim() : ""
  return name === "" ? undefined : name
}

const { guard, cache } = getNetworkContext({ env: process.env })

/** The commit checked out in `cwd`, which a cached page is keyed by: a new commit is a new analysis. */
function getCurrentCommit(cwd) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" })
  return result.status === 0 ? result.stdout.trim() : "no-commit"
}

async function readPage(owner, repo, page, ref) {
  // Alerts are scoped to the ref being worked on. A branch carrying a fix is judged on its own
  // analysis, not on the default branch's still-open alert. With no analysis yet there are none.
  const refParam = ref === undefined ? "" : `&ref=${encodeURIComponent(ref)}`
  const url = `repos/${owner}/${repo}/code-scanning/alerts?state=open&per_page=${PAGE_SIZE}&page=${page}${refParam}`
  try {
    const { value } = await cache.through(
      `gh:${url}@${getCurrentCommit(process.cwd())}`,
      () => fetchPage(url),
      // Only a page that was read is kept; a failure is asked for again.
      (result) => result.failure === undefined,
    )
    return value
  } catch (error) {
    if (!(error instanceof NetworkGuardError)) throw error
    return { failure: { kind: error.code, message: error.message } }
  }
}

async function fetchPage(url) {
  const result = await guard.request("api.github.com", (signal) =>
    runCommand("gh", ["api", url, "--include"], { signal, http: true }),
  )
  if (result.error) {
    return { failure: { kind: "gh-not-installed", message: result.error.message } }
  }
  let parsed
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return {
      failure: { kind: "unreadable", message: (result.stderr || result.stdout).slice(0, 300) },
    }
  }
  if (Array.isArray(parsed)) return { alerts: parsed }
  const message = String(parsed?.message ?? "")
  if (/no analysis found/i.test(message)) return { alerts: [] }
  if (/advanced security must be enabled|code scanning is not enabled/i.test(message)) {
    return { disabled: true }
  }
  if (
    String(parsed?.status) === "401" ||
    /requires authentication|bad credentials/i.test(message)
  ) {
    return { failure: { kind: "not-authenticated", message } }
  }
  if (String(parsed?.status) === "403" || String(parsed?.status) === "404") {
    return { failure: { kind: "no-access", message } }
  }
  return { failure: { kind: "unreadable", message: message || result.stderr.slice(0, 300) } }
}

function getHasToken(env) {
  return Boolean(env["GH_TOKEN"] || env["GITHUB_TOKEN"])
}

/** The repository and ref to read alerts for: CI's own (`GITHUB_REPOSITORY`, `GITHUB_REF`), else the local checkout's. */
function resolveTarget(env) {
  if (getIsCi(env) && env["GITHUB_REPOSITORY"]) {
    const [owner, repo] = env["GITHUB_REPOSITORY"].split("/")
    if (owner && repo) return { owner, repo, ref: env["GITHUB_REF"] || undefined }
  }
  const target = resolveOwnerRepo(process.cwd())
  if (target === undefined) return undefined
  const branch = getCurrentBranch(process.cwd())
  return { ...target, ref: branch === undefined ? undefined : `refs/heads/${branch}` }
}

async function runMain() {
  if (getIsCi(process.env) && !getHasToken(process.env)) {
    return emit({
      ok: false,
      message:
        "no GH_TOKEN in CI; add `permissions: security-events: read` and `GH_TOKEN: ${{ github.token }}` to the contract job",
      data: { kind: "no-token" },
    })
  }
  const target = resolveTarget(process.env)
  if (target === undefined) {
    return emit({
      ok: true,
      data: { skipped: `no GitHub remote found for ${path.basename(process.cwd())}` },
    })
  }
  const alerts = []
  let outcome
  let exhausted = false
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await readPage(target.owner, target.repo, page, target.ref)
    if (result.failure !== undefined || result.disabled === true) {
      outcome = result
      break
    }
    alerts.push(...result.alerts.map(flatten))
    if (result.alerts.length < PAGE_SIZE) {
      exhausted = true
      break
    }
  }
  if (outcome?.failure !== undefined) {
    emit({ ok: false, message: outcome.failure.message, data: { kind: outcome.failure.kind } })
  } else if (outcome?.disabled === true) {
    emit({ ok: true, data: { skipped: "code scanning is not enabled for this repository" } })
  } else if (!exhausted) {
    emit({
      ok: false,
      message: `more than ${String(MAX_PAGES * PAGE_SIZE)} open alerts; refusing to judge a truncated list`,
      data: { kind: "truncated" },
    })
  } else {
    emit({ ok: true, data: { repo: `${target.owner}/${target.repo}`, alerts } })
  }
}

await runMain()
