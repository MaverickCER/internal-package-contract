// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SecurityKit`: the package runs IPC's security baseline kit, and every kit category is either run
 * or skipped with a reason that says why it can't apply.
 *
 * Reads: the package's test files (`*.test.*` and `*.spec.*` outside `node_modules`, `dist`,
 * `coverage` and `reports`) for a call of `describeKit` imported from
 * `@maverickcer/internal-package-contract/security/vitest`. Also reads the records `describeKit`
 * writes under `reports/security-kit/`, one per test file, during the `Tests` run.
 *
 * Fails when:
 * - no test file calls `describeKit`;
 * - a test file calls it but this run wrote no record for it (Vitest did not run the file);
 * - a record is older than this run's `Tests` step, or is not a kit record;
 * - a kit has problems (a category neither run nor skipped, or a skip reason that defers the work);
 * - across all kits, a category is neither run nor validly skipped.
 *
 * Only records written inside this run's `Tests` window count, so a record left from an earlier
 * run never passes the check. Never warns.
 *
 * Exceptions: none. A category that can't apply is recorded in the kit's own `skip`, beside the
 * cases, with its reason.
 *
 * Runs in the consumer `contract` job and in IPC's own self-contract. It waits on `Tests`.
 */
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { CheckDefinitionConfig, CheckEvidence, PolicyResult } from "repo-contract"
import { REPORT_DIR, reportFileName } from "../security/report.js"
import { findSkipReasonProblem } from "../security/skip.js"
import { CATEGORY_IDS, type CategoryId } from "../security/types.js"

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist", "coverage", "reports"])
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u
const KIT_IMPORT = /from\s+["'][^"']*security\/vitest(?:\.[cm]?[jt]s)?["']/u
const KIT_CALL = /\bdescribeKit\s*\(/u

/** The fields of a record, read as own properties only. */
interface ReadRecord {
  readonly file: string
  readonly generatedAt: number
  readonly categoriesRun: readonly string[]
  readonly skip: Readonly<Record<string, string>>
  readonly problems: readonly string[]
}

async function testFiles(dir: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue
      const inside = await testFiles(path.join(dir, entry.name))
      found.push(...inside.map((file) => `${entry.name}/${file}`))
    } else if (entry.isFile() && TEST_FILE.test(entry.name)) found.push(entry.name)
  }
  return found
}

/**
 * @param root - the package root.
 * @returns the test files, relative to `root` with `/` separators, that import `describeKit` from
 *   the kit and call it.
 * @example
 * ```ts
 * await listWiredTestFiles(process.cwd()) // ["test/security-kit.test.ts"]
 * ```
 */
export async function listWiredTestFiles(root: string): Promise<string[]> {
  const wired: string[] = []
  for (const file of await testFiles(root)) {
    const text = String(await readFile(path.join(root, file)))
    if (KIT_IMPORT.test(text) && KIT_CALL.test(text)) wired.push(file)
  }
  return wired.sort()
}

function own(value: unknown, key: string): unknown {
  return Object.hasOwn(Object(value) as object, key)
    ? (value as Record<string, unknown>)[key]
    : undefined
}

function getStringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? [...value]
    : undefined
}

/**
 * @param text - the contents of one record file.
 * @returns the record's fields, or `undefined` when the text is not a version 1 kit record.
 * @example
 * ```ts
 * readRecord("{}") // undefined
 * ```
 */
export function readRecord(text: string): ReadRecord | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // Not JSON: it has no field, so it is refused below as any other text that is no record.
  }
  const file = own(value, "file")
  const generatedAt = own(value, "generatedAt")
  const categoriesRun = getStringList(own(value, "categoriesRun"))
  const problems = getStringList(own(value, "problems"))
  const rawSkip = own(value, "skip")
  if (own(value, "version") !== 1 || typeof file !== "string" || typeof generatedAt !== "string")
    return undefined
  if (categoriesRun === undefined || problems === undefined) return undefined
  if (typeof rawSkip !== "object" || rawSkip === null || Array.isArray(rawSkip)) return undefined
  const time = Date.parse(generatedAt)
  if (Number.isNaN(time)) return undefined
  const skip: Record<string, string> = Object.create(null) as Record<string, string>
  for (const key of Object.keys(rawSkip)) {
    const reason = own(rawSkip, key)
    if (typeof reason !== "string") return undefined
    skip[key] = reason
  }
  return { file, generatedAt: time, categoriesRun, skip, problems }
}

/**
 * Judges the wired test files and their records against the `Tests` run's window.
 *
 * @param input.wired - the test files that call `describeKit`.
 * @param input.records - each record file's name and text.
 * @param input.tests - the `Tests` step's evidence, or `undefined` when it did not run.
 * @returns the check's verdict.
 * @example
 * ```ts
 * judgeSecurityKit({ wired: [], records: [], tests: undefined }).outcome // "fail"
 * ```
 */
export function judgeSecurityKit(input: {
  readonly wired: readonly string[]
  readonly records: readonly { readonly name: string; readonly text: string }[]
  readonly tests: Pick<CheckEvidence, "startedAt" | "completedAt" | "status"> | undefined
}): PolicyResult {
  const fail = (lines: readonly string[]): PolicyResult => ({
    outcome: "fail",
    rationale: `SecurityKit: ${lines.join("\n")}\nFix each line above, then run the contract again.`,
  })
  if (input.wired.length === 0)
    return fail([
      'No test file runs the security kit. Add test/security-kit.test.ts that imports describeKit from "@maverickcer/internal-package-contract/security/vitest" and calls it with the package\'s cases and a skip reason for each category that cannot apply. See docs/security-kit.md.',
    ])
  if (input.tests === undefined || input.tests.status !== "completed")
    return fail([
      "The Tests step did not complete, so this run wrote no kit records the check can trust. Fix Tests, then run the contract again.",
    ])
  const from = Date.parse(input.tests.startedAt)
  const to = Date.parse(input.tests.completedAt)
  const problems: string[] = []
  const fresh = new Map<string, ReadRecord>()
  const byName = new Map(input.records.map((record) => [record.name, record.text]))
  for (const file of input.wired) {
    const text = byName.get(reportFileName(file))
    if (text === undefined) {
      problems.push(
        `${file} calls describeKit, but this run wrote no record for it under ${REPORT_DIR}. Make sure Vitest runs ${file} (check its include patterns), then run the contract again.`,
      )
      continue
    }
    const record = readRecord(text)
    if (record === undefined) {
      problems.push(
        `${REPORT_DIR}/${reportFileName(file)} is not a kit record. Delete ${REPORT_DIR} and run the contract again.`,
      )
      continue
    }
    if (record.generatedAt < from || record.generatedAt > to) {
      problems.push(
        `The record for ${file} was written at ${new Date(record.generatedAt).toISOString()}, outside this run's Tests step, so it is from an earlier run. Make sure Vitest runs ${file}, then run the contract again.`,
      )
      continue
    }
    fresh.set(file, record)
    for (const problem of record.problems) problems.push(`Fix the kit in ${file}: ${problem}`)
  }
  const run = new Set<string>()
  const skipped = new Map<string, string>()
  for (const record of fresh.values()) {
    for (const id of record.categoriesRun) run.add(id)
    for (const [id, reason] of Object.entries(record.skip))
      if (!skipped.has(id)) skipped.set(id, reason)
  }
  if (fresh.size === input.wired.length) {
    for (const id of CATEGORY_IDS satisfies readonly CategoryId[]) {
      if (run.has(id)) continue
      const reason = skipped.get(id)
      if (reason === undefined) {
        problems.push(
          `No kit runs or skips "${id}". Add its cases, or add skip["${id}"] with the reason it cannot apply.`,
        )
        continue
      }
      const problem = findSkipReasonProblem(reason)
      if (problem !== undefined) problems.push(`Fix the skip reason for "${id}": it ${problem}`)
    }
  }
  if (problems.length > 0) return fail(problems)
  return {
    outcome: "pass",
    rationale: `SecurityKit: ${String(input.wired.length)} test file(s) run the kit; ${String(run.size)} categories run, ${String(CATEGORY_IDS.length - run.size)} skipped with a reason.`,
  }
}

/** The record of each wired file that has one. */
async function readRecords(
  root: string,
  wired: readonly string[],
): Promise<{ name: string; text: string }[]> {
  const texts = new Map<string, string>()
  for (const name of wired.map(reportFileName)) {
    try {
      texts.set(name, String(await readFile(path.join(root, REPORT_DIR, name))))
    } catch {
      // No record: the verdict names the file it is missing for.
    }
  }
  return [...texts].map(([name, text]) => ({ name, text }))
}

/**
 * @param input - Test seam.
 * @param input.cwd - The package root; defaults to the working directory.
 * @returns the `SecurityKit` check. It waits on `Tests`, whose run writes the records it reads.
 * @example
 * ```ts
 * const checks = { SecurityKit: { ...createSecurityKitCheck(), dependsOn: ["Tests"] as const } }
 * ```
 */
export function createSecurityKitCheck(
  input: { readonly cwd?: string } = {},
): CheckDefinitionConfig {
  return {
    // The verdict comes from the files Tests wrote; this command only gives the step evidence.
    run: ["node", "--version"],
    policy: async (ctx): Promise<PolicyResult> => {
      const root = input.cwd ?? process.cwd()
      const wired = await listWiredTestFiles(root)
      return judgeSecurityKit({
        wired,
        records: await readRecords(root, wired),
        tests: ctx.dependencies["Tests"],
      })
    },
  }
}
