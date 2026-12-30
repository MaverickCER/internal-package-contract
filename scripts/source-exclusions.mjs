// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The folders a source scan never reads: installed packages, test fixtures, build output, git's own folder and
// Stryker's sandbox copies. One rule for every scanner of a package's source (scripts/naming/scan.mjs and
// security/library/declared-names.ts), so a folder one of them reads is never one the other skips. Any other folder
// is read, dot-named ones included: generated source often lives in one, such as `.generated/`.
import { STRYKER_SANDBOX } from "./stryker-sandbox.mjs"

/** Folder names, as `/name/` path segments, that no source scan reads. */
export const EXCLUDED_SEGMENTS = ["/node_modules/", "/fixtures/", "/dist/", "/.git/"]

/**
 * @param {string} relative - a path relative to the scanned root, with `/` separators. A folder ends with `/`.
 * @returns {boolean} whether a source scan leaves it out.
 */
export function getIsExcludedSourcePath(relative) {
  return (
    EXCLUDED_SEGMENTS.some((segment) => `/${relative}`.includes(segment)) ||
    STRYKER_SANDBOX.test(relative)
  )
}
