// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// How long the commands that are not checks (init, upgrade, env, audit-pins) let a tool they start run. A check's
// limit is its definition's timeoutMs (checks/standard.ts); these are the same idea for the commands. A tool stopped
// at its limit is reported as not having run to the end, and the command stops there.

/** A question to git or gh: a tag list, a remote URL, one API call. */
export const QUERY_LIMIT_MS = 2 * 60_000

/** A step that installs or rewrites the package, such as `npm install` or repo-contract's own init. */
export const STEP_LIMIT_MS = 15 * 60_000
