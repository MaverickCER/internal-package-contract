// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The CWE ids security findings carry. A finding line ends its subject and severity with ` (CWE-<n>)`, for
 * example `- tar [high] (CWE-1395): ...`, so a reader or a tool finds the weakness class in the same place on every
 * check. A finding with no well-known weakness class carries no id.
 */

/** Dependency on a component with a known vulnerability (CWE-1395): what `npm audit` reports. */
export const CWE_VULNERABLE_COMPONENT = "CWE-1395"

/** Reliance on a component that is not trustworthy enough (CWE-1357): what a Socket alert reports. */
export const CWE_UNTRUSTWORTHY_COMPONENT = "CWE-1357"

const CWE_ID = /^CWE-[1-9]\d*$/

/**
 * @param ids - CWE ids; a value that is not shaped `CWE-<n>` is left out.
 * @returns ` (CWE-1, CWE-2)` to place after a finding's subject and severity, or `""` for none.
 */
export function formatCweSuffix(ids: readonly unknown[] | undefined): string {
  const valid = ids?.filter((id): id is string => typeof id === "string" && CWE_ID.test(id)) ?? []
  return valid.length === 0 ? "" : ` (${valid.join(", ")})`
}
