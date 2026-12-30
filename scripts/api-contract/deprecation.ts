// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The deprecation path, as `ApiContract` enforces it: an export is marked `@deprecated` in a release before a later
// release removes it. The baseline is the last release's API, so "the baseline marks it" means a release already
// said so. Removal then needs a breaking bump (a minor on 0.x, a major from 1.0.0), which `getRequiredLevelFor` already
// asks of any removal, so the removal is never earlier than the next minor.

import type { ApiContractChange } from "./evidence-types.js"
import type { NormalizedMember } from "./model-normalizer.js"

/** The kinds of change that take something out of the public API. */
const REMOVAL_KINDS: ReadonlySet<ApiContractChange["kind"]> = new Set([
  "export-removed",
  "property-removed",
  "enum-member-removed",
])

/**
 * @param member - A member of the baseline.
 * @param baseline - Every member of the baseline, by canonical reference.
 * @returns Whether the member, or an ancestor that held it, is marked `@deprecated`. A class marked `@deprecated`
 *   deprecates its own properties and methods.
 */
function getDeprecatedWithAncestors(
  member: NormalizedMember,
  baseline: ReadonlyMap<string, NormalizedMember>,
): boolean {
  const seen = new Set<string>()
  for (
    let current: NormalizedMember | undefined = member;
    current !== undefined && !seen.has(current.canonicalReference);
    current =
      current.parentCanonicalReference === undefined
        ? undefined
        : baseline.get(current.parentCanonicalReference)
  ) {
    if (current.isDeprecated) return true
    seen.add(current.canonicalReference)
  }
  return false
}

/**
 * @param diff - One target's classified changes.
 * @param baseline - The target's baseline members, by canonical reference.
 * @returns The scoped name of each removed member that the baseline did not mark `@deprecated`, in diff order.
 */
export function getRemovalsWithoutDeprecation(
  diff: readonly ApiContractChange[],
  baseline: ReadonlyMap<string, NormalizedMember>,
): string[] {
  return diff
    .filter((change) => REMOVAL_KINDS.has(change.kind))
    .flatMap((change) => {
      const reference = change.id.slice(0, change.id.length - change.kind.length - 1)
      const member = baseline.get(reference)
      return member === undefined || getDeprecatedWithAncestors(member, baseline)
        ? []
        : [change.path]
    })
}
