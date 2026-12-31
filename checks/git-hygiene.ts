// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `GitHygiene`: the repository is publishable. Nothing tracked that must not be, nothing imported
 * that is not tracked, and a `package.json` that scopes what ships.
 *
 * Reads, through `scripts/git-hygiene.mjs`: whether this is a git repository, every tracked path,
 * and tracked files holding a merge-conflict marker. Also the imports of tracked source that
 * resolve only to an untracked file. Also the text of `.gitignore`, and whether `.gitattributes`,
 * `.editorconfig` and `.nvmrc` exist. Also which of `private`, `files`, `license`, `repository`,
 * `engines.node` and `type` package.json carries.
 *
 * Fails when this is not a git repository, or when there is no `.gitignore`. Fails on a tracked
 * path that is build output, `node_modules`, coverage, reports, `.stryker-tmp`, a log or a tarball.
 * Fails on a tracked file holding a conflict marker, and on an import that resolves only to an
 * untracked file. Fails when a non-private package has no `files` array. Warns, never fails, when
 * `.gitignore` omits an essential. Warns when `.gitattributes`, `.editorconfig` or `.nvmrc` is
 * missing. Warns when package.json lacks `license`, `repository` (non-private only), `engines.node`
 * or `type`.
 *
 * Exceptions: none. `internal-package-contract init` scaffolds the missing files.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { STRYKER_SANDBOX } from "../scripts/stryker-sandbox.mjs"
import { describeAbnormalTermination, PACKAGE_ROOT } from "./shared.js"

interface GitHygieneEvidence {
  readonly isRepo: boolean
  readonly gitignore?: string
  readonly gitattributesPresent: boolean
  readonly editorconfigPresent: boolean
  readonly nvmrcPresent: boolean
  readonly tracked: readonly string[]
  readonly conflictFiles: readonly string[]
  readonly untrackedTargets: readonly { file: string; specifier: string; target: string }[]
  readonly pkg: {
    readonly private: boolean
    readonly hasFiles: boolean
    readonly hasLicense: boolean
    readonly hasRepository: boolean
    readonly hasEnginesNode: boolean
    readonly hasType: boolean
    readonly hasPackageManager: boolean
  }
}

/** Path prefixes / suffixes that must never be committed. */
const MUST_IGNORE_TRACKED = [
  /^node_modules\//,
  /(^|\/)node_modules\//,
  /^dist\//,
  /^build\//,
  /^coverage\//,
  /^reports\//,
  STRYKER_SANDBOX,
  /\.log$/,
  /\.tgz$/,
]

/** Substrings a `.gitignore` must contain to be considered complete. */
const GITIGNORE_ESSENTIALS = ["node_modules", "dist", "coverage", ".stryker-tmp", "reports"]

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "git-hygiene.mjs")

/** Issues that block a publish outright: something that must never be committed, or a `package.json` gap an unscoped publish would ship as-is. */
function collectBlockingIssues(ev: GitHygieneEvidence): string[] {
  const blocking: string[] = []

  if (ev.gitignore === undefined) {
    blocking.push("no .gitignore; run `internal-package-contract init`")
  }

  const badTracked = ev.tracked.filter((f) => MUST_IGNORE_TRACKED.some((re) => re.test(f)))
  if (badTracked.length > 0) {
    blocking.push(
      `${String(badTracked.length)} tracked file(s) that must not be committed: ${badTracked.join(", ")}`,
    )
  }

  if (ev.conflictFiles.length > 0) {
    blocking.push(`unresolved merge-conflict marker(s) in: ${ev.conflictFiles.join(", ")}`)
  }

  if (ev.untrackedTargets.length > 0) {
    blocking.push(
      `${String(ev.untrackedTargets.length)} import(s) that resolve only to a file git does not track, so a clean checkout (CI, a consumer) will not have it; add the file, or fix the .gitignore pattern that hides it: ${ev.untrackedTargets
        .map(({ file, specifier, target }) => `${file} imports ${specifier} (${target})`)
        .join("; ")}`,
    )
  }

  if (!ev.pkg.private && !ev.pkg.hasFiles) {
    blocking.push('package.json has no "files" array, so an unscoped publish ships the whole tree')
  }

  return blocking
}

/** Non-blocking suggestions: a present-but-incomplete `.gitignore`, missing `package.json` niceties, missing repo scaffolding files. */
function collectWarnings(ev: GitHygieneEvidence): string[] {
  const warnings: string[] = []

  if (ev.gitignore !== undefined) {
    // Stryker disable next-line OptionalChaining: unreachable, not just unobservable -- this line
    // only ever runs inside the `ev.gitignore !== undefined` guard just above, so `ev.gitignore`
    // can never be nullish here; the `?.` exists only to satisfy the field's own optional type.
    const missing = GITIGNORE_ESSENTIALS.filter((e) => !ev.gitignore?.includes(e))
    if (missing.length > 0) warnings.push(`.gitignore does not mention: ${missing.join(", ")}`)
  }

  if (!ev.pkg.hasLicense) warnings.push('package.json has no "license"')
  if (!ev.pkg.private && !ev.pkg.hasRepository) warnings.push('package.json has no "repository"')
  if (!ev.pkg.hasEnginesNode) warnings.push('package.json has no "engines.node"')
  if (!ev.pkg.hasType) warnings.push('package.json has no "type" ("module" or "commonjs")')
  if (!ev.gitattributesPresent) warnings.push("no .gitattributes")
  if (!ev.editorconfigPresent) warnings.push("no .editorconfig")
  if (!ev.nvmrcPresent) warnings.push("no .nvmrc")

  return warnings
}

export const GIT_HYGIENE_CHECK: CheckDefinitionConfig = {
  run: ["node", SCRIPT_PATH],
  output: { format: "json" },
  policy: ({ result }): PolicyResult => {
    const terminated = describeAbnormalTermination(result, "git-hygiene")
    if (terminated) return { outcome: "fail", rationale: terminated }

    if (
      !result.output?.success ||
      typeof result.output.value !== "object" ||
      result.output.value === null
    ) {
      return {
        outcome: "fail",
        rationale:
          "Git hygiene: evidence gatherer produced no readable JSON. Run `git status` to check the repository, then run the check again.",
      }
    }
    const ev = result.output.value as GitHygieneEvidence

    if (!ev.isRepo) {
      return { outcome: "fail", rationale: "Git hygiene: not a git repository. Run `git init`." }
    }

    const blocking = collectBlockingIssues(ev)
    const warnings = collectWarnings(ev)

    if (blocking.length > 0) {
      return {
        outcome: "fail",
        rationale: [
          "Git hygiene: blocking issue(s). Fix each one:",
          ...blocking.map((b) => `- ${b}`),
          ...(warnings.length > 0
            ? ["", "Also (non-blocking):", ...warnings.map((w) => `- ${w}`)]
            : []),
        ].join("\n"),
      }
    }

    if (warnings.length > 0) {
      return {
        outcome: "warn",
        rationale: [
          "Git hygiene: no blocking issues; non-blocking suggestions. Fix them when the repository allows:",
          ...warnings.map((w) => `- ${w}`),
          "",
          "Run `internal-package-contract init` to scaffold the missing repo files.",
        ].join("\n"),
      }
    }

    return { outcome: "pass", rationale: "Git hygiene: repo is clean and publishable." }
  },
}
