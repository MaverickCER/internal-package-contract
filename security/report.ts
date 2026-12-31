// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The record `describeKit` writes during a test run, and the rules the `SecurityKit` check reads it
 * by. One file per test file that runs a kit, under `reports/security-kit/`.
 *
 * The check accepts a record only when the test run of the same contract run wrote it, so a record
 * left from an earlier run never counts.
 */
import { CATEGORY_IDS, type CategoryId, type Kit } from "./types.js"
import { listKitProblems } from "./skip.js"

/** Where `describeKit` writes its records, relative to the package root. */
export const REPORT_DIR = "reports/security-kit"

/** What `describeKit` records about one kit. */
export interface KitReport {
  readonly version: 1
  /** The test file that ran the kit, relative to the package root, with `/` separators. */
  readonly file: string
  /** When the record was written, as an ISO 8601 time. */
  readonly generatedAt: string
  /** The categories at least one case covers. */
  readonly categoriesRun: readonly CategoryId[]
  /** The categories skipped, each with its reason. */
  readonly skip: Readonly<Partial<Record<CategoryId, string>>>
  /** What `listKitProblems` found; empty for a complete kit. */
  readonly problems: readonly string[]
  /** How many cases the kit has. */
  readonly caseCount: number
}

/**
 * @param kit - the kit a test file runs.
 * @param file - that test file, relative to the package root.
 * @param now - the time to record.
 * @returns the record `describeKit` writes for it.
 * @example
 * ```ts
 * createKitReport({ cases: [] }, "test/security-kit.test.ts", new Date(0)).problems.length // 22
 * ```
 */
export function createKitReport(kit: Kit, file: string, now: Date): KitReport {
  const run = new Set(kit.cases.map((item) => item.category))
  const skip: Partial<Record<CategoryId, string>> = {}
  for (const id of CATEGORY_IDS)
    if (kit.skip !== undefined && Object.hasOwn(kit.skip, id)) skip[id] = String(kit.skip[id])
  return {
    version: 1,
    file: file.split("\\").join("/"),
    generatedAt: now.toISOString(),
    categoriesRun: CATEGORY_IDS.filter((id) => run.has(id)),
    skip,
    problems: listKitProblems(kit),
    caseCount: kit.cases.length,
  }
}

/**
 * @param file - a test file, relative to the package root.
 * @returns the name of its record under {@link REPORT_DIR}: the path with each separator, and the colon of a Windows drive, as `__`.
 * @example
 * ```ts
 * reportFileName("test/security/kit.test.ts") // "test__security__kit.test.ts.json"
 * ```
 */
export function reportFileName(file: string): string {
  return `${file.split(/[\\/:]/u).join("__")}.json`
}
