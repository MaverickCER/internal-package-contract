// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `describeKit`: turns a kit into Vitest tests. The only file in the kit that imports `vitest`.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { describe, it } from "vitest"
import { REPORT_DIR, createKitReport, reportFileName } from "./report.js"
import { listKitProblems } from "./skip.js"
import type { Case, CaseResult, Kit } from "./types.js"

/** One test the helper registers. */
export interface KitTest {
  /** The test's title. */
  readonly title: string
  /** Runs the check. Rejects with the text to show when the check fails. */
  run(): Promise<void>
}

/**
 * @param kit - the package's kit.
 * @returns the tests `describeKit` registers: one that fails with every problem `listKitProblems` finds
 *   (or passes when there is none), then one for each case. A failing case rejects with what was
 *   observed, the fix, and the case's sources.
 * @example
 * ```ts
 * const tests = listKitTests({ cases: [], skip: {} })
 * await tests[0]!.run() // rejects: every category is neither run nor skipped
 * ```
 */
export function listKitTests(kit: Kit): KitTest[] {
  const complete: KitTest = {
    title: "every category is run or skipped with a reason",
    async run() {
      const problems = listKitProblems(kit)
      if (problems.length > 0)
        throw new Error(
          `The kit has ${String(problems.length)} problem(s):\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
        )
    },
  }
  const unique: KitTest = {
    title: "case ids are unique",
    async run() {
      const seen = new Set<string>()
      const repeated: string[] = []
      for (const { id } of kit.cases) {
        if (seen.has(id)) repeated.push(id)
        seen.add(id)
      }
      if (repeated.length > 0)
        throw new Error(
          `These case ids appear more than once: ${[...new Set(repeated)].join(", ")}. Give each case a unique id.`,
        )
    },
  }
  return [complete, unique, ...kit.cases.map((item) => getCaseTest(item))]
}

function getCaseTest(item: Case): KitTest {
  return {
    title: item.id,
    async run() {
      let result: CaseResult
      try {
        result = await item.run()
      } catch (error) {
        throw new Error(
          `The case threw instead of returning a result: ${error instanceof Error ? error.message : String(error)}\nA case must never throw. Fix the runner or the adapter that built it.`,
          { cause: error },
        )
      }
      if (!result.ok)
        throw new Error(
          `${result.observed}\nFix: ${result.fix}\nSources: ${item.sources.join(", ")}`,
        )
    },
  }
}

/**
 * Registers a Vitest `describe` with the kit's tests: one test that fails with the list of problems
 * `listKitProblems` finds, one that fails on a repeated case id, and one `it` for each case. A failing
 * case's message holds what was observed, the fix and the sources.
 *
 * Before the cases run, it writes the record the `SecurityKit` check reads: one JSON file per test
 * file under `reports/security-kit/` (see `createKitReport`). With `report: false` it writes none, and
 * `SecurityKit` then fails for that test file.
 *
 * @param kit - the package's kit.
 * @param options - `name`: the `describe` title, default `"security kit"`. `timeoutMs`: the time limit of each case, default 60,000.
 *   `report`: write the record, default `true`. `root`: the package root the record path is relative to, default the working directory.
 * @example
 * ```ts
 * import { describeKit } from "@maverickcer/internal-package-contract/security/vitest"
 * describeKit({ cases: listLibraryCases({ entries }), skip: { "authn-authz": "No HTTP surface: functions only." } })
 * ```
 */
export function describeKit(
  kit: Kit,
  options: {
    readonly name?: string
    readonly timeoutMs?: number
    readonly report?: boolean
    readonly root?: string
  } = {},
): void {
  describe(options.name ?? "security kit", () => {
    // The first test writes the kit's record for the SecurityKit check. It is a test, not a hook, so it runs
    // and reports on its own, and it reads the test file's path from its own task.
    if (options.report !== false)
      it("writes the kit report", ({ task }) => {
        const root = options.root ?? process.cwd()
        const file = path.relative(root, task.file.filepath)
        mkdirSync(path.join(root, REPORT_DIR), { recursive: true })
        writeFileSync(
          path.join(root, REPORT_DIR, reportFileName(file)),
          `${JSON.stringify(createKitReport(kit, file, new Date()), null, 2)}\n`,
        )
      })
    for (const test of listKitTests(kit))
      it(test.title, () => test.run(), options.timeoutMs ?? 60_000)
  })
}
