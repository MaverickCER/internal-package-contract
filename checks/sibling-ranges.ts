// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SiblingRanges`: every range package.json declares on a sibling package admits that sibling's latest published
 * version. By default the siblings are every `@maverickcer/` package, repo-contract, data-cap and
 * internal-package-contract. A range that leaves out the latest version makes a consumer that already has it install a
 * second, older copy, and this package then runs against that one.
 *
 * Reads: package.json (`dependencies`, `peerDependencies`, `optionalDependencies` and `devDependencies`), and, for
 * each sibling named there, the registry's dist-tags (`<registry>/-/package/<name>/dist-tags`). Each name is one
 * request through the network guard (`scripts/network-guard.mjs`). No .npmrc and no npm configuration is read. A git
 * or file dependency is left to `PinConsistency`.
 *
 * Fails, in every mode, on a range that excludes the latest version, and names the range to write. Fails on a range
 * in a form other than `^x.y.z`, `~x.y.z` or `x.y.z`, on a sibling the registry has no latest version for, on a
 * package.json that is not JSON, and on a `registry` option that is not an https URL. Passes a package with no
 * sibling dependency, and a directory with no package.json.
 *
 * Not verified: when the registry does not answer for a sibling (no connection, a timeout, a rate limit it does not
 * lift, a server error), the result is "not verified", code `registry-unreachable`, and names the siblings and the
 * fix. The summary counts it on its own and it does not fail the run. In a release run (`IPC_RELEASE=1` in the env the
 * consumer passes, as the managed release workflow's contract step sets it) the same answer fails, so nothing is
 * published on a range nobody checked. A stale range among the answers that did come fails either way.
 *
 * Cache: each answer is kept for the UTC day in the network checks' day cache
 * (`node_modules/.cache/internal-package-contract/`), with the time it was fetched, and the result says how old the
 * oldest answer it used is. The cache is off in CI and with `IPC_NETWORK_CACHE=off`; a release run neither reads nor
 * writes it.
 *
 * Options: `siblings` (package names, and `@scope/*` for a whole scope) and `registry` (default
 * `https://registry.npmjs.org`). To change them, replace the check:
 * `checks.SiblingRanges = createSiblingRangesCheck(env, { siblings: ["@acme/*"] })`.
 *
 * Exceptions: none. Change the range, or wait for the registry to answer.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import type { createGuard } from "../scripts/network-guard.mjs"
import {
  DEFAULT_REGISTRY,
  getIsRegistryUrl,
  getLatestVersions,
} from "../scripts/sibling-latest.mjs"
import {
  DEFAULT_SIBLINGS,
  getSiblingNames,
  getSiblingRangeProblems,
} from "../scripts/sibling-ranges.mjs"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"
import type { Env } from "./shared.js"
import { getIsReleaseRun, createUnverifiedResult } from "./unverified.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "sibling-ranges-read.mjs")

/** What `scripts/sibling-ranges-read.mjs` prints. */
type SiblingRead =
  | { readonly ok: true; readonly state: "none" }
  | { readonly ok: true; readonly state: "read"; readonly packageJson: string }

/** The options a consumer may set, and the test seams. */
export interface SiblingRangesOptions {
  /** Package names, and `@scope/*` for every package of a scope. Default: {@link DEFAULT_SIBLINGS}. */
  readonly siblings?: readonly string[]
  /** The registry asked, an https URL. Default: `https://registry.npmjs.org`. */
  readonly registry?: string
  /** @internal Test seam: the package root the cache lives under; the working directory otherwise. */
  readonly cwd?: string
  /** @internal Test seam: the clock. */
  readonly getNow?: () => number
  /** @internal Test seam: replaces the global `fetch`. */
  readonly fetch?: typeof fetch
  /** @internal Test seam: the network guard. */
  readonly guard?: ReturnType<typeof createGuard>
}

/**
 * @param ms - an age in milliseconds.
 * @returns the age in words, to the minute below an hour and to the hour above.
 */
export function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "under a minute"
  if (minutes < 60) return `${String(minutes)} min`
  return `${String(Math.floor(minutes / 60))} h`
}

/**
 * @param env - the environment the consumer passes; `IPC_RELEASE=1` makes this a release run.
 * @param options - the siblings and the registry; see {@link SiblingRangesOptions}.
 * @returns the `SiblingRanges` check.
 */
export function createSiblingRangesCheck(
  env: Env,
  options: SiblingRangesOptions = {},
): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<SiblingRead>(
        result,
        "sibling-ranges-read",
        "SiblingRanges:",
      )
      if (!envelope.ok) return envelope.result
      const read = envelope.value
      if (read.state === "none") {
        return {
          outcome: "pass",
          rationale: "SiblingRanges: no package.json here, so no range to check.",
        }
      }
      const registry = options.registry ?? DEFAULT_REGISTRY
      if (!getIsRegistryUrl(registry)) {
        return {
          outcome: "fail",
          rationale: `SiblingRanges: the registry option is "${registry}", which is not an https URL without credentials, query or fragment. Pass one, such as ${DEFAULT_REGISTRY}.`,
        }
      }
      const siblings = options.siblings ?? DEFAULT_SIBLINGS
      let names: string[]
      try {
        names = getSiblingNames(read.packageJson, siblings)
      } catch (error) {
        return {
          outcome: "fail",
          rationale: `SiblingRanges: package.json is not JSON (${error instanceof Error ? error.message : String(error)}). Fix it, then run the check again.`,
        }
      }
      if (names.length === 0) {
        return {
          outcome: "pass",
          rationale: `SiblingRanges: package.json depends on no sibling package (${siblings.join(", ")}).`,
        }
      }

      const release = getIsReleaseRun(env)
      const clock = options.getNow ?? Date.now
      const answers = await getLatestVersions({
        names,
        registry,
        env,
        release,
        cwd: options.cwd ?? process.cwd(),
        getNow: clock,
        fetch: options.fetch,
        guard: options.guard,
      })
      const skipped = new Set([
        ...answers.missing.map((entry) => entry.name),
        ...answers.unanswered.map((entry) => entry.name),
      ])
      const problems = [
        ...getSiblingRangeProblems(read.packageJson, answers.latest, {
          siblings,
          unanswered: skipped,
        }),
        ...answers.missing.map(
          (entry) =>
            `${registry} has no latest version of "${entry.name}" (${entry.reason}). Check the name in package.json, or leave it out of the siblings option, then run the check again.`,
        ),
      ]
      const unanswered = answers.unanswered.map((entry) => `${entry.name} (${entry.reason})`)
      const notes =
        unanswered.length > 0
          ? [`Not checked, since ${registry} did not answer: ${unanswered.join(", ")}.`]
          : []
      if (problems.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `SiblingRanges: ${String(problems.length)} sibling range problem(s). Fix each:`,
            ...problems.map((problem) => `- ${problem}`),
            ...notes,
          ].join("\n"),
        }
      }
      const answered = names.length - unanswered.length
      const now = clock()
      const source =
        answers.cached === 0
          ? "asked the registry in this run"
          : `${String(answers.cached)} from the cache, the oldest fetched ${formatAge(now - (answers.oldestFetchedAt ?? now))} ago`
      if (unanswered.length > 0) {
        return createUnverifiedResult({
          env,
          check: "SiblingRanges",
          code: "registry-unreachable",
          rationale: `${registry} did not answer for ${unanswered.join(", ")}, so ${unanswered.length === 1 ? "that range was" : "those ranges were"} not checked; ${String(answered)} other range(s) admit their latest version.`,
        })
      }
      return {
        outcome: "pass",
        rationale: `SiblingRanges: all ${String(names.length)} sibling range(s) admit the latest published version (${release ? "a release run, so every answer was asked for now" : source}).`,
      }
    },
  }
}
