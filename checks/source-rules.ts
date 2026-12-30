// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SourceRules`: the library's source passes the rules this standard does not let a package drop, whatever its own ESLint
 * config says. `Lint` runs the package's config, and a config that leaves out the baseline, or the block that reads
 * types, passes `Lint` with nothing said.
 *
 * Reads: every JavaScript and TypeScript file under `src/`, apart from declarations, tests (`*.test.*`, `*.spec.*`,
 * `__tests__/`), stories and fixtures (`scripts/eslint/source-rules.mjs`). The rules:
 * - no network connection (`ipc/no-network`), no MD5 or SHA-1 (`ipc/no-weak-hash`), and no import of a package's
 *   documentation (`ipc/no-documentation-import`);
 * - no promise dropped or misused (`no-floating-promises`, `no-misused-promises`, `await-thenable`, `return-await`);
 * - no plain mistake: a `switch` that misses a case, a numeric sort with no comparison, a loop that never runs twice,
 *   and the others in `eslint-typed.mjs` and `scripts/eslint/logic-rules.mjs`.
 *
 * The rules that read types run on the TypeScript files of a package with a `tsconfig.json`.
 *
 * Fails on each finding, naming the file, the line and the rule. Fails on a file it cannot read, such as one no tsconfig
 * includes, and on a comment that sets a rule (`eslint <rule>: off`). Fails when `src/` holds no file to read. Passes a
 * package with no `src/` folder, and says so.
 *
 * A rule sees one file at a time. What a dependency does, a name worked out at run time, and a mistake that is valid
 * code are for `BundledDependencies`, `SecuritySocket`, `Tests` and `Mutation`. `void promise` counts as handled: it says
 * the drop is meant.
 *
 * Exceptions: an `eslint-disable` comment where the code is, with its reason, which `Suppressions` reads back. A file
 * whose purpose is the exception, such as an HTTP adapter, carries one at its top.
 *
 * Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package has no
 * `src/`, and its own ESLint config holds the same rules.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import type { SourceScan } from "../scripts/source-rules-scan.mjs"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-source-rules.mjs")

/** What `scripts/check-source-rules.mjs` prints. */
type SourceRulesReport =
  { readonly ok: false; readonly error: string } | ({ readonly ok: true } & SourceScan)

/** @returns the `SourceRules` check. */
export function createSourceRulesCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<SourceRulesReport>(
        result,
        "check-source-rules",
        "SourceRules:",
      )
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok) {
        return {
          outcome: "fail",
          rationale: `SourceRules: ${report.error} Fix that, then run the check again.`,
        }
      }
      if (report.state === "none") {
        return {
          outcome: "pass",
          rationale: "SourceRules: this package has no src/ folder, so no file was read.",
        }
      }
      if (report.files === 0) {
        return {
          outcome: "fail",
          rationale:
            "SourceRules: read 0 files, so no rule was checked. src/ holds no JavaScript or TypeScript source; add it, or remove the folder.",
        }
      }
      if (report.problems.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `SourceRules: ${String(report.problems.length)} finding(s) in src/. Fix each, or give the reason it is right in an eslint-disable comment there:`,
            ...report.problems.map((problem) => `- ${problem}`),
          ].join("\n"),
        }
      }
      const typed = report.typed
        ? ""
        : " The rules that read types did not run: there is no tsconfig.json."
      return {
        outcome: "pass",
        rationale: `SourceRules: ${String(report.files)} file(s) in src/ pass, with ${String(report.excused)} finding(s) excused by a comment.${typed}`,
      }
    },
  }
}
