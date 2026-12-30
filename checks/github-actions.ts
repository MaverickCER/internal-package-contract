// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `GithubActions`: every workflow under `.github/workflows/` passes actionlint.
 *
 * Reads: the workflow files, through actionlint 1.7.12 (`scripts/actionlint/run.mjs`). The binary is fetched from
 * the official GitHub release once, its archive checked against the release's checksums file before it is
 * unpacked, and the binary checked again before every run (`scripts/actionlint/assets.mjs`). A mismatch stops the
 * check and nothing is run. It is cached under `node_modules/.cache/internal-package-contract/actionlint`, or the
 * folder `IPC_ACTIONLINT_CACHE` names. `ACTIONLINT_BIN` runs a binary of your own instead.
 *
 * Environment: the script gets only what this check hands on from the env the consumer passes: `PATH` and the
 * system folders a process needs, `ACTIONLINT_BIN`, `IPC_ACTIONLINT_CACHE`, `SHELLCHECK_OPTS`, `XDG_CONFIG_HOME`, and
 * `HTTPS_PROXY`, `HTTP_PROXY` and
 * `NO_PROXY`, which Node's fetch honors through `NODE_USE_ENV_PROXY`. No token is handed on.
 *
 * Shell lint: actionlint checks the shell in `run:` steps with shellcheck, and skips that without a word when it finds
 * none. So the run script finds shellcheck on `PATH` (or at the path package.json's
 * `"internal-package-contract"."githubActions"."shellcheck"` names) and hands actionlint its path; with none, the check
 * fails and names an install command per OS. The opt-out, `"shellcheck": "skip"`, runs without shell lint, prints so,
 * and the result says "shell lint skipped by opt-out". The template never sets it. `SHELLCHECK_OPTS` and
 * `XDG_CONFIG_HOME` are handed on for shellcheck's own settings.
 *
 * Fails on any finding, and when the verified binary or shellcheck cannot be had, naming why. Fails when actionlint cannot resolve
 * a project root because this is not a git repository yet; the fix is `git init`, as `GitHygiene` says. Never warns.
 * Passes with no `.github/workflows/` directory. Passes on a clean exit with no JSON: some actionlint versions print
 * nothing.
 *
 * Exceptions: none.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import {
  describeAbnormalTermination,
  combineOutput,
  type Env,
  findFirstExisting,
  PACKAGE_ROOT,
  formatUnparseableJson,
} from "./shared.js"

const RUN_SCRIPT = path.join(PACKAGE_ROOT, "scripts", "actionlint", "run.mjs")

/** What the run script prints when the opt-out turned shell lint off; the result records it. */
const SHELL_LINT_SKIPPED = "shell lint skipped by opt-out"

/** What the run script prints when it could not get a verified binary: its code and what to do. */
const NOT_RUN_PATTERN = /^actionlint was not run \(([a-z-]+)\): (.+)$/mu

/** The variables a process needs to start and find programs on each platform. */
const SYSTEM_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
]

/** The proxy variables Node's fetch reads once NODE_USE_ENV_PROXY is set. */
const PROXY_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "NO_PROXY",
  "no_proxy",
]

/**
 * @param env - the environment the consumer passes.
 * @returns the environment the run script gets: the named keys of `env` that are set, and nothing ambient.
 */
export function buildActionlintEnv(env: Env): Record<string, string> {
  const picked = Object.create(null) as Record<string, string>
  for (const key of [
    ...SYSTEM_KEYS,
    ...PROXY_KEYS,
    "ACTIONLINT_BIN",
    "IPC_ACTIONLINT_CACHE",
    "SHELLCHECK_OPTS",
    "XDG_CONFIG_HOME",
  ]) {
    const value = env[key]
    if (value !== undefined && value !== "") picked[key] = value
  }
  if (PROXY_KEYS.some((key) => picked[key] !== undefined)) picked["NODE_USE_ENV_PROXY"] = "1"
  return picked
}

/** actionlint's own exact wording when it can't resolve a project root because the consumer isn't a git repository yet. Matched on content, not `.git` presence, so this only fires for the real cause. A different actionlint failure (a crash, a bad flag) is never masked, even when a test fixture or an unusual checkout also lacks `.git`. */
const NOT_A_GIT_REPO_PATTERN = /no project was found in any parent director/i

interface ActionlintFinding {
  readonly message: string
  readonly filepath: string
  readonly line: number
  readonly column: number
  readonly kind?: string
}

/**
 * @param env - the environment the consumer passes; see the Environment paragraph above.
 * @returns the `GithubActions` check.
 */
export function createGithubActionsCheck(env: Env): CheckDefinitionConfig {
  return {
    // Node by its own path, so the script starts even when no PATH is handed on.
    run: [process.execPath, RUN_SCRIPT, "-format", "{{json .}}", "-no-color"],
    inheritEnv: false,
    env: buildActionlintEnv(env),
    output: { format: "json" },
    policy: getGithubActionsPolicy,
  }
}

function getGithubActionsPolicy({
  result,
}: Parameters<CheckDefinitionConfig["policy"]>[0]): PolicyResult {
  if (!findFirstExisting([".github/workflows"])) {
    return {
      outcome: "pass",
      rationale: "GitHub Actions: no .github/workflows/ directory to lint.",
    }
  }

  const terminated = describeAbnormalTermination(result, "actionlint")
  if (terminated) return { outcome: "fail", rationale: terminated }

  const notRun = NOT_RUN_PATTERN.exec(combineOutput(result))
  if (notRun) {
    return {
      outcome: "fail",
      rationale: `GitHub Actions: actionlint was not run. See docs/checks/GithubActions.md for where it comes from. ${String(notRun[2])}`,
    }
  }

  const value: unknown = result.output?.success ? result.output.value : undefined
  const skipped = result.stderr.includes(SHELL_LINT_SKIPPED) ? `; ${SHELL_LINT_SKIPPED}` : ""

  if (!Array.isArray(value)) {
    // Some actionlint versions print nothing and exit 0 when there are no
    // findings, so a clean exit with empty or unparseable output passes.
    if (result.exitCode === 0) {
      return {
        outcome: "pass",
        rationale: `GitHub Actions: actionlint reported 0 issues${skipped}.`,
      }
    }
    const printed = combineOutput(result)
    if (NOT_A_GIT_REPO_PATTERN.test(printed)) {
      return {
        outcome: "fail",
        rationale:
          'GitHub Actions: not a git repository yet; actionlint needs one to resolve the project root. Run `git init` (see README "Adopt it"), then re-run.',
      }
    }
    return {
      outcome: "fail",
      rationale: formatUnparseableJson(
        "GitHub Actions: actionlint",
        printed,
        "",
        " Run `actionlint` by hand to see its output.",
      ),
    }
  }

  const findings = value as readonly ActionlintFinding[]
  if (findings.length === 0) {
    return { outcome: "pass", rationale: `GitHub Actions: actionlint reported 0 issues${skipped}.` }
  }

  return {
    outcome: "fail",
    rationale: [
      `GitHub Actions: actionlint reported ${String(findings.length)} issue(s)${skipped}. Fix each one:`,
      ...findings.map(
        (f) =>
          `- ${f.filepath}:${String(f.line)}:${String(f.column)}${f.kind ? ` [${f.kind}]` : ""} ${f.message}`,
      ),
    ].join("\n"),
  }
}

/**
 * The check with an empty environment: actionlint runs, but with no `PATH` it cannot find shellcheck or pyflakes for
 * the scripts in `run:` steps, and no proxy is used. Prefer `createGithubActionsCheck(env)`.
 */
export const GITHUB_ACTIONS_CHECK: CheckDefinitionConfig = createGithubActionsCheck({})
