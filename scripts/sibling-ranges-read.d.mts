// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** What the `SiblingRanges` check reads: the text of package.json in `cwd`, or that there is none. */
export function readManifest(
  cwd: string,
): { ok: true; state: "read"; packageJson: string } | { ok: true; state: "none" }
