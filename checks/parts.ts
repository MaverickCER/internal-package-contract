// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * A check in two halves, for a package that needs one of them changed. The evidence is the command,
 * its working directory, environment, timeout and output format. The policy is what that evidence
 * must show. Every check this package ships has both, so none needs a bespoke customization point.
 *
 * `createCheckWithPolicy` keeps the standard's evidence and judges it by another rule. `createCheckWithEvidence` keeps
 * the rule and collects the evidence another way. `getEvidence`, `getPolicy`, `composeCheck`,
 * `getAllEvidence` and `getAllPolicies` are the pieces those two are made of.
 *
 * ```ts
 * import { createStandardChecks } from "@maverickcer/internal-package-contract/checks/standard"
 * import { getPolicy, createCheckWithEvidence, createCheckWithPolicy } from "@maverickcer/internal-package-contract/checks/parts"
 *
 * const checks = createStandardChecks(process.env)
 * // Keep the standard's evidence, judge it by your own rule.
 * checks.Coverage = createCheckWithPolicy(checks.Coverage, myPolicy)
 * // Keep the standard's rule, collect the evidence your own way.
 * checks.Lint = createCheckWithEvidence(checks.Lint, { run: ["eslint", "--format", "json", "src"] })
 * ```
 *
 * The evidence scripts (`scripts/check-*.mjs`) are exported as
 * `@maverickcer/internal-package-contract/scripts/*`. A package can run one directly, or wrap it, without the
 * contract.
 */
import type { CheckDefinitionConfig } from "repo-contract"

/** Everything about a check except its policy: the part that collects evidence. */
export type EvidenceSpec = Omit<CheckDefinitionConfig, "policy">

/** The part of a check that judges evidence. */
export type CheckPolicy = CheckDefinitionConfig["policy"]

/**
 * @param check - a check definition.
 * @returns its evidence half (the command and how to read it), without the policy.
 */
export function getEvidence(check: CheckDefinitionConfig): EvidenceSpec {
  return Object.fromEntries(
    Object.entries(check).filter(([key]) => key !== "policy"),
  ) as EvidenceSpec
}

/**
 * @param check - a check definition.
 * @returns its policy half.
 */
export function getPolicy(check: CheckDefinitionConfig): CheckPolicy {
  return check.policy
}

/**
 * @param evidence - how to collect the evidence.
 * @param policy - how to judge it.
 * @returns the whole check.
 */
export function composeCheck(evidence: EvidenceSpec, policy: CheckPolicy): CheckDefinitionConfig {
  return { ...evidence, policy }
}

/**
 * @param check - the check to adapt.
 * @param policy - the policy that replaces the check's own.
 * @returns the same evidence, judged by `policy`.
 */
export function createCheckWithPolicy(
  check: CheckDefinitionConfig,
  policy: CheckPolicy,
): CheckDefinitionConfig {
  return composeCheck(getEvidence(check), policy)
}

/**
 * @param check - the check to adapt.
 * @param evidence - the fields of the evidence to replace (`run`, `output`, `cwd`, `env`, `timeoutMs`, ...).
 *   Anything left out keeps the check's own value.
 * @returns the check's own policy, over the adapted evidence.
 */
export function createCheckWithEvidence(
  check: CheckDefinitionConfig,
  evidence: Partial<EvidenceSpec>,
): CheckDefinitionConfig {
  return composeCheck({ ...getEvidence(check), ...evidence }, check.policy)
}

/**
 * @param checks - a set of checks, keyed by id (for example `createStandardChecks(process.env)`).
 * @returns the evidence half of each, keyed by id.
 */
export function getAllEvidence(
  checks: Readonly<Record<string, CheckDefinitionConfig>>,
): Record<string, EvidenceSpec> {
  return Object.fromEntries(Object.entries(checks).map(([id, check]) => [id, getEvidence(check)]))
}

/**
 * @param checks - a set of checks, keyed by id (for example `createStandardChecks(process.env)`).
 * @returns the policy half of each, keyed by id.
 */
export function getAllPolicies(
  checks: Readonly<Record<string, CheckDefinitionConfig>>,
): Record<string, CheckPolicy> {
  return Object.fromEntries(Object.entries(checks).map(([id, check]) => [id, check.policy]))
}
