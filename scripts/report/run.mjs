// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract report`: what this change does to the package, as Markdown to paste into a pull
// request. The facts come from scripts/report/collect.mjs and the text from scripts/report/render.mjs. The base
// is `--base <ref>`, else `origin/main`, else `main`; with none of them the command refuses. `--out <file>`
// writes the report instead of printing it.
//
// `--comment --pr <number>` puts the report on the pull request as one comment that later runs update in place
// (scripts/report/comment.mjs). The repository is `--repo <owner/repo>`, else the one `origin` names. With
// `--dry-run` it says what it would send and sends nothing.

import path from "node:path"

import { resolveOwnerRepo } from "../github-repo.mjs"
import { createGhClient } from "../github/ruleset.mjs"
import { applyComment, planComment } from "./comment.mjs"
import { collect, getDefaultBase } from "./collect.mjs"
import { BASE_NEXT, getIsGitRef, getRefusal } from "../spawn-guards.mjs"
import { render } from "./render.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

const USAGE =
  "Usage: internal-package-contract report [--base <ref>] [--out <file>] [--comment --pr <number> [--repo <owner/repo>] [--dry-run]]\n"

/**
 * @param {object} options
 * @param {string[]} options.argv - the arguments after the command.
 * @param {string} options.cwd - the package.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{ client?: import("../github/ruleset.mjs").GhClient, resolve?: () => { owner: string, repo: string } | undefined }} [options.hooks]
 *   - what a test replaces: the GitHub client and the repository `origin` names.
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks = {} }) {
  /** @type {string | undefined} */
  let base
  /** @type {string | undefined} */
  let out
  /** @type {string | undefined} */
  let pr
  /** @type {string | undefined} */
  let repository
  let comment = false
  let dryRun = false
  let reading
  for (const arg of argv) {
    if (reading !== undefined) {
      if (reading === "base") base = arg
      else if (reading === "out") out = arg
      else if (reading === "pr") pr = arg
      else repository = arg
      reading = undefined
    } else if (arg === "--base") reading = "base"
    else if (arg === "--out") reading = "out"
    else if (arg === "--pr") reading = "pr"
    else if (arg === "--repo") reading = "repo"
    else if (arg === "--comment") comment = true
    else if (arg === "--dry-run") dryRun = true
    else {
      io.writeError(`report: unknown argument ${arg}.\n${USAGE}`)
      return 1
    }
  }
  if (reading !== undefined) {
    io.writeError(`report: --${reading} needs a value.\n${USAGE}`)
    return 1
  }
  if (base !== undefined && !getIsGitRef(base)) {
    io.writeError(
      `${getRefusal(`report: --base ${JSON.stringify(base.slice(0, 60))}`, BASE_NEXT)}\n`,
    )
    return 1
  }
  if (!comment && (pr !== undefined || repository !== undefined || dryRun)) {
    io.writeError(
      `report: --pr, --repo and --dry-run belong to --comment. Add --comment, or remove them.\n${USAGE}`,
    )
    return 1
  }
  if (comment && !/^[1-9]\d*$/.test(String(pr))) {
    io.writeError(`report: --comment needs the pull request number. Add --pr <number>.\n${USAGE}`)
    return 1
  }
  const against = base ?? getDefaultBase(cwd)
  if (against === undefined) {
    io.writeError(
      "report: no base to measure against (no origin/main or main); give one with --base <ref>.\n",
    )
    return 1
  }
  const text = render(collect(cwd, against))
  if (out === undefined && !comment) io.writeOut(text)
  if (out !== undefined) {
    writeFileAtomic(path.resolve(cwd, out), text)
    io.writeOut(`[report] wrote ${out}\n`)
  }
  if (!comment) return 0

  const named = /^([^/\s]+)\/([^/\s]+)$/.exec(String(repository))
  const target =
    repository === undefined
      ? (hooks.resolve ?? (() => resolveOwnerRepo(cwd)))()
      : named && { owner: String(named[1]), repo: String(named[2]) }
  if (!target) {
    io.writeError(
      "report: could not tell which GitHub repository to comment on. Give it as --repo <owner/repo>, or set an `origin` remote that names one.\n",
    )
    return 1
  }
  const client = hooks.client ?? createGhClient(cwd)
  const plan = planComment({
    client,
    owner: target.owner,
    repo: target.repo,
    pullRequest: Number(pr),
    report: text,
  })
  const result = applyComment(plan, client, { dryRun })
  if (result.ok) io.writeOut(`[report] ${result.message}\n`)
  else io.writeError(`[report] ${result.message}\n`)
  return result.ok ? 0 : 1
}
