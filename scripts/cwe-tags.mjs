// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The CWE ids in GitHub code-scanning rule tags, which write one as `external/cwe/cwe-079`.
// Read by scripts/code-scanning-alerts.mjs, which reports each alert with its ids.

/**
 * @param {unknown} tags - a rule's `tags`; anything but an array reads as none.
 * @returns {string[]} each id as `CWE-<n>` without leading zeros, in order, once.
 */
export function getCweFromTags(tags) {
  if (!Array.isArray(tags)) return []
  const found = new Set()
  for (const tag of tags) {
    const match = typeof tag === "string" ? /^external\/cwe\/cwe-(\d+)$/iu.exec(tag) : null
    if (match !== null && Number(match[1]) > 0) found.add(`CWE-${String(Number(match[1]))}`)
  }
  return [...found]
}
