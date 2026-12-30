// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The factory behind `ApiDocs`, `ApiDocsReport`, `ReadmeExample`, `Schema`, `Build` and `Size`: one
 * of the package's own npm scripts, run as a check.
 *
 * Reads: `scripts` in the package's package.json, and the script's exit code and output. With
 * `mustNotChange`, the script runs through `scripts/run-generated.mjs`. That wrapper hashes the
 * watched paths before and after, so a regeneration that changes a committed file is seen without
 * git history.
 *
 * Fails when the script exits non-zero. With `mustNotChange`, fails when it regenerated any watched
 * file: the committed output is stale. Never warns. When the package has no such script,
 * `whenMissing: "fail"` fails (`Build`). The default passes and says the check does not apply
 * (`ReadmeExample`, `Schema`, the rest).
 *
 * Exceptions: none; the script owns its own rules (a size budget, a schema generator).
 *
 * Where each runs is set in `checks/standard.ts`. All six run in the consumer `contract` job and
 * both git hooks. None runs in IPC's own self-contract, which has no build and no library surface.
 */
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { describeAbnormalTermination, combineOutput, getHasScript } from "./shared.js"

const RUN_GENERATED_SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "run-generated.mjs",
)

/** Options for {@link createNpmScriptCheck}. */
export interface NpmScriptCheckOptions {
  /** The npm script to run (`npm run <script>`). */
  readonly script: string
  /** Human-readable name for rationales (e.g. "Build", "Schema"). */
  readonly label: string
  /**
   * When the consumer has no such script. `"skip"`, the default, passes with a note: not every
   * package generates schemas or API docs. `"fail"` blocks: the package must have this script.
   */
  readonly whenMissing?: "skip" | "fail"
  /**
   * Paths (repo-relative dirs/files) whose contents must be byte-identical
   * before and after the script runs: i.e. the script only verified
   * already-committed generated output. Setting this switches execution to the
   * hash-diff wrapper.
   */
  readonly mustNotChange?: readonly string[]
}

interface GeneratedResult {
  readonly ran: boolean
  readonly exitCode: number | null
  readonly changed: readonly string[]
}

/**
 * Builds a check that runs `npm run <script>` in the consumer's repo.
 * @param options - see {@link NpmScriptCheckOptions}.
 * @returns the configured check.
 */
export function createNpmScriptCheck(options: NpmScriptCheckOptions): CheckDefinitionConfig {
  // Stryker disable next-line StringLiteral: an equivalent mutant -- `whenMissing`'s only use
  // (below) is `whenMissing === "fail"`, so any default other than the literal string `"fail"`
  // itself (this default, or a mutated one) is behaviorally identical: "not fail" always means
  // "skip". Hand-verified: forcing this default to `""` leaves every test in npm-script.test.ts
  // passing unchanged.
  const { script, label, whenMissing = "skip", mustNotChange } = options
  const watchesArtifacts = Boolean(mustNotChange && mustNotChange.length > 0)

  // Stryker disable ArrayDeclaration: unreachable, not just unobservable -- `watchesArtifacts` is
  // only ever `true` when `mustNotChange` is itself truthy with `length > 0` (see above), so by
  // the time this ternary's true branch runs, `mustNotChange` can never be nullish: the `?? []`
  // fallback exists only to satisfy the parameter's own `readonly string[] | undefined` type, and
  // no call can ever reach it at runtime.
  const run = watchesArtifacts
    ? ["node", RUN_GENERATED_SCRIPT, script, ...(mustNotChange ?? [])]
    : ["npm", "--loglevel=silent", "run", script]
  // Stryker restore ArrayDeclaration

  return {
    run,
    policy: ({ result }): PolicyResult => {
      if (!getHasScript(script)) {
        return whenMissing === "fail"
          ? {
              outcome: "fail",
              rationale: `${label}: the consumer defines no \`${script}\` npm script. Add one so this can be verified.`,
            }
          : {
              outcome: "pass",
              rationale: `${label}: no \`${script}\` npm script, so it does not apply to this package.`,
            }
      }

      const terminated = describeAbnormalTermination(result, `\`npm run ${script}\``)
      if (terminated) return { outcome: "fail", rationale: terminated }

      if (!watchesArtifacts) {
        if (result.exitCode !== 0) {
          const tail = combineOutput(result).slice(-4000)
          return {
            outcome: "fail",
            rationale: `${label}: \`npm run ${script}\` exited ${String(result.exitCode)}. Fix what it printed, then run \`npm run ${script}\` again.${tail ? `\n${tail}` : ""}`,
          }
        }
        return { outcome: "pass", rationale: `${label}: \`npm run ${script}\` succeeded.` }
      }

      let parsed: GeneratedResult
      try {
        // Stryker disable next-line StringLiteral: unreachable, not just unobservable --
        // `String.prototype.split` always returns an array with at least one element (even
        // `"".split("\n")` is `[""]`), so `.at(-1)` on it can never be `undefined`; the `?? ""`
        // fallback exists only to satisfy `.at`'s own possibly-`undefined` return type.
        const lastLine = result.stdout.trim().split("\n").at(-1) ?? ""
        parsed = JSON.parse(lastLine) as GeneratedResult
      } catch {
        return {
          outcome: "fail",
          rationale: `${label}: could not read the regeneration result. Run \`npm run ${script}\` by hand and fix what it prints.\n${combineOutput(result).slice(-3000)}`,
        }
      }

      if (parsed.exitCode !== 0) {
        return {
          outcome: "fail",
          rationale: `${label}: \`npm run ${script}\` exited ${String(parsed.exitCode)}. Fix what it printed, then run \`npm run ${script}\` again.\n${combineOutput(result).slice(-3000)}`,
        }
      }

      if (parsed.changed.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `${label}: \`npm run ${script}\` regenerated ${String(parsed.changed.length)} file(s): the committed output is stale. Run it locally and commit:`,
            ...parsed.changed.map((p) => `- ${p}`),
          ].join("\n"),
        }
      }

      return {
        outcome: "pass",
        rationale: `${label}: \`npm run ${script}\` succeeded and regenerated nothing.`,
      }
    },
  }
}
