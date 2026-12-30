// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Release-level arithmetic for `ApiContract`: which of `none`/`patch`/`minor`/`major` is larger, whether a
 * declared bump covers a required one, and what a classified diff requires. Below 1.0.0 the requirement is
 * deflated, so a 0.x package reaches 1.0.0 only through a hand-written `major` changeset.
 */

import type { ContractImpact, RequiredReleaseLevel } from "./evidence-types.js"

/** Every release level, largest bump first. */
const LEVELS_DESCENDING: readonly RequiredReleaseLevel[] = ["major", "minor", "patch", "none"]

/** Ranks a release level by bump magnitude. `"none"` ranks below `"patch"`. */
const LEVEL_RANK: Record<RequiredReleaseLevel, number> = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
}

/**
 * The higher-magnitude of two release levels. `undefined` is treated as identity
 * (`getMaxLevel(x, undefined) === x`), so folding an empty list of levels yields `undefined`.
 * @param a - one level, or `undefined`.
 * @param b - the other level, or `undefined`.
 * @returns whichever ranks higher, or the one defined operand, or `undefined` if both are.
 */
export function getMaxLevel(
  a: RequiredReleaseLevel | undefined,
  b: RequiredReleaseLevel | undefined,
): RequiredReleaseLevel | undefined {
  return LEVELS_DESCENDING.find((level) => level === a || level === b)
}

/**
 * Whether `declared` is at least as large a bump as `required`: the api-contract gate's
 * core comparison. Anything satisfies a `"none"` requirement; `"none"` satisfies only `"none"`.
 * @param declared - the level the branch's changesets declare.
 * @param required - the minimum level the public-API diff requires.
 * @returns `true` iff `declared` ranks at least as high as `required`.
 */
export function rankAtLeast(
  declared: RequiredReleaseLevel,
  required: RequiredReleaseLevel,
): boolean {
  return LEVEL_RANK[declared] >= LEVEL_RANK[required]
}

/**
 * The release level one contract delta requires.
 *
 * Below 1.0.0 the level is deflated one step: a breaking change needs `minor`, and a widening
 * change needs only `patch`. That is the usual 0.x convention, and the changeset generator applies
 * it too. It also makes 1.0.0 a decision. No API diff can require a `major` while the package is
 * 0.x. So the version reaches 1.0.0 only through a hand-written `major` changeset, which satisfies
 * every requirement.
 * @param impact - the classified impact of the delta.
 * @param widensSurface - whether any change adds to the public surface (`*-added`, a widened release tag).
 * @param preOne - whether the package is below 1.0.0.
 * @returns the required level, or `undefined` when the impact is indeterminate.
 */
export function getRequiredLevelFor(
  impact: ContractImpact,
  widensSurface: boolean,
  preOne: boolean,
): RequiredReleaseLevel | undefined {
  if (impact === "unknown") return undefined
  if (impact === "breaking") return preOne ? "minor" : "major"
  if (impact === "compatible") return widensSurface && !preOne ? "minor" : "patch"
  return "none"
}
