// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `GitHooks`: git in this clone uses the bundled hooks, so a commit and a push run the contract
 * before CI does.
 *
 * Reads: whether the working directory is a repository, `core.hooksPath`, `contract-queue.hooksPath`
 * (where the machine queue's link hands each hook), and the real location of the bundled `hooks/`
 * directory, through `scripts/check-git-hooks.mjs` and `scripts/git-hooks.mjs`.
 *
 * Warns when the hooks are not installed: a convenience lost, not a defect in the package, and CI is
 * the gate. Fails when `contract-queue.hooksPath` is set but names a folder that does not exist, or
 * one that is not the bundled `hooks/`: a configured gate that cannot run, so a commit goes through
 * unchecked. Passes under CI without looking, and outside a git repository.
 *
 * Exceptions: none needed. `npx internal-package-contract install-hooks` sets `core.hooksPath` once
 * per clone. Nothing installs hooks from an install script, which a supply-chain policy would have
 * to trust.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-git-hooks.mjs")

interface HooksReport {
  readonly ok: boolean
  readonly state?:
    "ci" | "not-a-repo" | "installed" | "missing" | "queue-path-missing" | "queue-path-other"
  readonly queuedPath?: string
  readonly expected?: string
}

/** @returns the `GitHooks` check. */
export function createGitHooksCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<HooksReport>(result, "check-git-hooks", "GitHooks:")
      if (!envelope.ok) return envelope.result
      switch (envelope.value.state) {
        case "installed":
          return {
            outcome: "pass",
            rationale: "GitHooks: git is using the bundled internal-package-contract hooks.",
          }
        case "ci":
          return {
            outcome: "pass",
            rationale: "GitHooks: not checked in CI, where this contract is the gate.",
          }
        case "not-a-repo":
          return { outcome: "pass", rationale: "GitHooks: not a git repository." }
        case "queue-path-missing":
        case "queue-path-other": {
          const { state, queuedPath = "", expected = "hooks" } = envelope.value
          const what =
            state === "queue-path-missing"
              ? "which does not exist, so no hook of this repository runs on a commit or a push"
              : "which is not the bundled hooks folder, so the contract does not run on a commit or a push"
          return {
            outcome: "fail",
            rationale: `GitHooks: contract-queue.hooksPath is ${JSON.stringify(queuedPath)}, ${what}. Point it at the bundled hooks: \`git config contract-queue.hooksPath ${expected}\`.`,
          }
        }
        default:
          return {
            outcome: "warn",
            rationale:
              "GitHooks: the bundled hooks are not installed, so commits and pushes are not checked locally and CI will be the first to find a failure. Run `npx internal-package-contract doctor` first, then `npx internal-package-contract install-hooks` once in this clone.",
          }
      }
    },
  }
}
