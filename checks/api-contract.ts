// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `ApiContract`: the public TypeScript API changed no more than the branch's changesets declare.
 *
 * Reads: `typedoc.json`, whose entry points are the targets (`scripts/api-contract/targets.ts`).
 * Then the fresh `dist/.dts/` the `Build` barrier produced, each target's committed baseline under
 * `.repo-contract/api-contract/`, `package.json`, and the pending `.changeset/*.md`. Extraction,
 * diff and classification live in `scripts/api-contract/check.ts`; this policy only reads its
 * evidence.
 *
 * Fails when the diff requires a higher release level than the changesets declare. Fails when the branch removes a
 * member the last release did not mark `@deprecated`: a member is deprecated in one release and removed in a later
 * one, and the removal itself needs a breaking bump, so it is never earlier than the next minor.
 * `"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in package.json turns that rule off. Fails when a
 * target's baseline records another version than package.json. The release did not refresh it, so
 * later changes would pass unjudged. The `version` script runs `update-baseline`, so the release
 * pull request carries the refreshed baselines. Fails when the branch rewrote a baseline while
 * package.json keeps the base branch's version (scripts/baseline-guard.mjs). Without the base
 * branch in the clone, that comparison is skipped. Fails when an exported interface with a literal
 * `version` member changed while that literal did not. No setting or record opts out of that rule.
 * Warns when the change could not be classified, so a person must confirm the declared bump. Passes
 * with no `typedoc.json`: the package documents no entry points this way. A target with no baseline
 * gets its first one written and passes; commit it.
 *
 * Exceptions: none. Add a changeset at the required level (`npx changeset add`). After a release,
 * `internal-package-contract update-baseline` regenerates the baselines.
 *
 * Runs in the consumer `contract` job and in both git hooks, after `Build`. IPC's own self-contract
 * leaves it out: this package has no library surface, and `SurfaceContract` guards its CLI.
 *
 * Limit: a behavior change behind an unchanged type signature is invisible here. `BehaviorChanges` covers the part
 * a test expects.
 */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { describeAbnormalTermination, formatUnparseableRationale } from "./shared.js"
import type {
  ApiContractEvidence,
  ApiContractTargetResult,
  RequiredReleaseLevel,
} from "../scripts/api-contract/evidence-types.js"

/** Absolute path to this feature's check script: resolved from IPC's own installed location, since `run` executes with the consumer's repo as cwd. */
const CHECK_SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "api-contract",
  "check.ts",
)

interface EvaluateApiContractPolicyInput {
  readonly evidence: ApiContractEvidence
  /** Whether a removal needs an earlier release that marked the member `@deprecated`. On unless a package opts out. */
  readonly requireDeprecation?: boolean
}

/** What a package sets under `"internal-package-contract"."apiContract"` in package.json, or passes to {@link createApiContract}. */
export interface ApiContractOptions {
  /**
   * Fail a removal that the last release did not mark `@deprecated`. The default is `true`: a member is deprecated
   * in one release and removed in a later one, never in the same. Set `false` for a package whose API is not yet
   * public enough to need a notice. Only the boolean `false` turns it off; anything else leaves it on.
   */
  readonly requireDeprecation?: boolean
}

interface ApiContractDeterminant {
  readonly summary: string
  readonly staleLiteralExplanations: readonly string[]
  readonly impactUnknown: boolean
  readonly currentVersion: string
  readonly minimumVersionLine: string | undefined
  readonly requiredLevel: RequiredReleaseLevel | undefined
  readonly declaredLevel: RequiredReleaseLevel
  readonly changesetsSatisfied: boolean | null
  readonly changesetsLine: string
  readonly breakingChangePaths: readonly string[]
  readonly lowerTierLine: string | undefined
}

/**
 * Renders what the branch's changesets declare vs. what the API diff requires, as one rationale line.
 * @param evidence - the api-contract check's evidence.
 * @returns the rendered "declared X / required Y" line.
 */
function formatChangesetsLine(evidence: ApiContractEvidence): string {
  const { declaredLevel, changesetCount } = evidence.changesets
  const required = evidence.requiredLevel ?? "unknown"
  const scope =
    changesetCount === 1 ? "1 changeset declares" : `${String(changesetCount)} changeset(s) declare`
  return `Release level: ${scope} \`${declaredLevel}\`; the API diff requires \`${required}\`.`
}

/**
 * @param results - Every target's own result.
 * @returns Every target's own summary, prefixed by target name when there's more than one target (a single-target consumer's summary needs no prefix noise).
 */
function formatLowerTierLine(evidence: ApiContractEvidence): string | undefined {
  const total = evidence.targets.reduce((sum, t) => sum + t.lowerTierDiff.length, 0)
  if (total === 0) return undefined
  return `${String(total)} non-public change(s) also detected across ${String(evidence.targets.length)} target(s) (informational only).`
}

/**
 * Reduces the raw api-contract evidence down to the fields the policy below branches on.
 * @param evidence - the api-contract check's evidence to summarize.
 * @returns the determinant fields the policy evaluates.
 */
function getApiContractDeterminant(evidence: ApiContractEvidence): ApiContractDeterminant {
  const allDiff: readonly (ApiContractTargetResult["diff"][number] & {
    readonly target: string
  })[] = evidence.targets.flatMap((t) => t.diff.map((change) => ({ ...change, target: t.target })))

  return {
    summary: evidence.summary,
    staleLiteralExplanations: allDiff
      .filter((change) => change.kind === "schema-version-literal-stale")
      .map((change) => `[${change.target}] ${change.explanation}`),
    impactUnknown: evidence.requiredLevel === undefined,
    currentVersion: evidence.currentVersion,
    minimumVersionLine:
      evidence.minimumRequiredVersion !== undefined
        ? `Minimum required version if released now: ${evidence.minimumRequiredVersion}.`
        : undefined,
    requiredLevel: evidence.requiredLevel,
    declaredLevel: evidence.changesets.declaredLevel,
    changesetsSatisfied: evidence.changesets.satisfied,
    changesetsLine: formatChangesetsLine(evidence),
    breakingChangePaths: allDiff
      .filter((change) => change.compatibility === "breaking")
      .map((change) => `[${change.target}] ${change.path}`),
    lowerTierLine: formatLowerTierLine(evidence),
  }
}

/**
 * The Changeset a contributor must add so the branch declares `level`.
 * @param level - the release level the public-API diff requires (never `"none"` here: a
 *   `"none"` requirement is always satisfied).
 * @returns an imperative sentence telling the contributor how to add the right changeset.
 */
function getRemediationForLevel(level: RequiredReleaseLevel | undefined): string {
  switch (level) {
    case "major":
      return "Run `npx changeset add` and declare a `major` bump for this change"
    case "minor":
      return "Run `npx changeset add` and declare a `minor` bump for this change"
    case "patch":
      return "Run `npx changeset add` and declare a `patch` bump for this change"
    default:
      return "Run `npx changeset add` and declare the required bump for this change"
  }
}

/**
 * Changesets drive versioning everywhere in this fleet, so this check can **gate**. It fails a PR
 * whose changesets declare a smaller bump than the public-API diff requires. Examples: a breaking
 * change with no changeset, or one declared as `patch` or `minor`. It also fails on an internal
 * schema-version literal that changed shape without its version marker being bumped. It warns
 * when the delta could not be classified, because a person must confirm the declared bump. A
 * behavioral breaking change behind an unchanged type signature is left to human review.
 * @param root0 - the policy input.
 * @param root0.evidence - the api-contract check's evidence to evaluate.
 * @returns the pass/warn/fail outcome and its rationale.
 */
export function evaluateApiContractPolicy({
  evidence,
  requireDeprecation = true,
}: EvaluateApiContractPolicyInput): PolicyResult {
  const determinant = getApiContractDeterminant(evidence)

  if (evidence.editedBaselines.length > 0) {
    return {
      outcome: "fail",
      rationale: [
        `ApiContract: this branch changed ${evidence.editedBaselines.join(", ")} while package.json stays at ${evidence.currentVersion}, the base branch's version.`,
        "A baseline moves only with a release, so editing it here would hide this branch's own API change.",
        "Restore the baseline from the base branch and declare the change with `npx changeset add`.",
      ].join("\n"),
    }
  }

  if (evidence.staleBaselines.length > 0) {
    return {
      outcome: "fail",
      rationale: [
        `ApiContract: package.json is ${evidence.currentVersion}, but these baselines record another version: ${evidence.staleBaselines.join(", ")}.`,
        "The release that set this version did not refresh them, so later API changes would pass unjudged.",
        "Run `npx internal-package-contract update-baseline` and commit the result, and add `internal-package-contract update-baseline` to the `version` script after the build so every release pull request refreshes them.",
      ].join("\n"),
    }
  }

  if (determinant.staleLiteralExplanations.length > 0) {
    return {
      outcome: "fail",
      rationale: [
        `Contract impact: ${determinant.summary}`,
        "",
        "Internal schema-version consistency violation(s). Fix each one:",
        ...determinant.staleLiteralExplanations.map((explanation) => `- ${explanation}`),
        ...(determinant.lowerTierLine ? ["", determinant.lowerTierLine] : []),
      ].join("\n"),
    }
  }

  const undeprecated = evidence.removedWithoutDeprecation ?? []
  if (requireDeprecation && undeprecated.length > 0) {
    return {
      outcome: "fail",
      rationale: [
        `ApiContract: this branch removes ${String(undeprecated.length)} member(s) that the last release did not mark \`@deprecated\`:`,
        ...undeprecated.map((name) => `- \`${name}\``),
        "",
        "A removal follows a release that deprecates the member, so users see the notice first.",
        "Put the members back, add a `@deprecated` tag to each that names its replacement, and release that. Remove them in a later minor release (a later major from 1.0.0).",
        'A package that does not need the notice sets `"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in package.json (see VERSIONING.md, Deprecation).',
      ].join("\n"),
    }
  }

  if (determinant.changesetsSatisfied === false) {
    const breaking = determinant.breakingChangePaths
    return {
      outcome: "fail",
      rationale: [
        `Contract impact: ${determinant.summary}`,
        "",
        determinant.changesetsLine,
        ...(breaking.length > 0
          ? ["", `Breaking public-API change(s): ${breaking.map((p) => `\`${p}\``).join(", ")}.`]
          : []),
        "",
        `The changesets on this branch do not declare a \`${determinant.requiredLevel ?? "?"}\` ` +
          `release. ${getRemediationForLevel(determinant.requiredLevel)}, so Changesets bumps ` +
          `the version correctly. Add that changeset, then run the check again.`,
        ...(determinant.lowerTierLine ? ["", determinant.lowerTierLine] : []),
      ].join("\n"),
    }
  }

  if (determinant.impactUnknown) {
    return {
      outcome: "warn",
      rationale: [
        `Contract impact: ${determinant.summary}`,
        "",
        `The public contract could not be deterministically classified, so no minimum required ` +
          `level can be established. The branch's changesets declare \`${determinant.declaredLevel}\`. ` +
          `Manually confirm that is an appropriate bump for this change. ` +
          `Run \`internal-package-contract report\` to read the change.`,
        ...(determinant.lowerTierLine ? ["", determinant.lowerTierLine] : []),
      ].join("\n"),
    }
  }

  return {
    outcome: "pass",
    rationale: [
      `Contract impact: ${determinant.summary}`,
      "",
      ...(determinant.minimumVersionLine ? [determinant.minimumVersionLine] : []),
      determinant.changesetsLine,
      ...(determinant.lowerTierLine ? ["", determinant.lowerTierLine] : []),
    ].join("\n"),
  }
}

// API Extractor stays inside scripts/api-contract/. check.ts extracts, diffs and classifies the
// contract, then compares the required level with the branch's changesets. The policy above only
// interprets that evidence; it never reads TypeScript, source or Git itself.
// A consumer with no typedoc.json documents no public entry points this way, so targets.ts has no
// targets and this check has nothing to compare. contract.ts is evaluated with the consumer repo as
// cwd, so this is decided once at assembly, as `resolveConfig` does. Otherwise check.ts would throw
// at run time and surface as an opaque JSON-parse failure.
const HAS_TYPEDOC_CONFIG = existsSync(path.join(process.cwd(), "typedoc.json"))

/**
 * Builds the check.
 * @param options - What the package changes from the default; see {@link ApiContractOptions}.
 * @returns The check definition.
 */
export function createApiContract(options: ApiContractOptions = {}): CheckDefinitionConfig {
  return HAS_TYPEDOC_CONFIG
    ? {
        run: ["tsx", CHECK_SCRIPT, "--release-tag=public"],
        output: { format: "json" },
        policy: ({ result }): PolicyResult => {
          const terminated = describeAbnormalTermination(result, "the api-contract check")
          if (terminated) return { outcome: "fail", rationale: terminated }

          if (!result.output?.success) {
            return {
              outcome: "fail",
              rationale: formatUnparseableRationale(
                "ApiContract:",
                result,
                " Run `npx tsx scripts/api-contract/check.ts --release-tag=public` by hand to see its output.",
              ),
            }
          }

          return evaluateApiContractPolicy({
            evidence: result.output.value as ApiContractEvidence,
            ...options,
          })
        },
      }
    : {
        run: ["node", "-e", ""],
        policy: (): PolicyResult => ({
          outcome: "pass",
          rationale:
            "ApiContract: no typedoc.json, so this package documents no public entry points to compare.",
        }),
      }
}

/**
 * @param cwd - The package root.
 * @returns The options package.json sets under `"internal-package-contract"."apiContract"`; none when the file or the key is missing or unreadable.
 */
export function readApiContractOptions(cwd: string): ApiContractOptions {
  let manifest: {
    readonly "internal-package-contract"?: {
      readonly apiContract?: { readonly requireDeprecation?: unknown }
    }
  } | null = null
  try {
    manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  } catch {
    // No package.json, or not JSON: it sets nothing.
  }
  return manifest?.["internal-package-contract"]?.apiContract?.requireDeprecation === false
    ? { requireDeprecation: false }
    : {}
}

export const API_CONTRACT_CHECK: CheckDefinitionConfig = createApiContract(
  readApiContractOptions(process.cwd()),
)
