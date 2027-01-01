// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `DocumentedImports`: every import of the package's own name that its documentation shows resolves through
 * package.json "exports". An example that names a subpath the package does not export fails for every reader who
 * copies it.
 *
 * Reads: package.json, and the files git tracks. In a JavaScript or TypeScript file, the lines of its doc comments; in
 * a Markdown file, every line, code fences included (`.changeset/*.md` among them); in MIGRATING.md and an ADR (under
 * `specs/adr/` or a `decisions/` folder), only fenced code, apart from a fence whose info string has the word
 * `before` (```` ```ts before ````): it shows the code a migration moves away from. Left out: CHANGELOG.md, `.changeset/README.md`, and
 * anything under `node_modules`, `dist` or a `fixtures` folder. The forms read are `from "<spec>"` (`import … from`,
 * `import type … from`, `export … from`, `export * from`), `import "<spec>"`, `import("<spec>")` and
 * `require("<spec>")`, in any quote style (`scripts/documented-imports.mjs`).
 *
 * Fails on an import whose subpath "exports" does not resolve, by Node's rules: an exact key, else the `*` pattern with
 * the longest prefix; a null target is missing; a string "exports" is `.` alone, and so is no "exports". Fails when the
 * key exists but has no target for the form: `require` needs a `require` or `default` condition, every other form an
 * `import` or `default` one. Fails a `before` fence in any other Markdown file, where a reader would copy it. Each
 * failure names the file, the line, and the missing key or condition. Fails when it read 0 files. Passes a package
 * with no name, and a private one, naming why. Leaves out an import with a placeholder in angle brackets, such as
 * `your-package/<subpath>`: it is read as standing for any subpath, so an export with
 * that literal name is not checked.
 *
 * Exceptions: none. Add the export, or change the import to one the package exports.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-documented-imports.mjs")

/** What `scripts/check-documented-imports.mjs` prints. */
type DocumentedImportsReport =
  | { readonly ok: false; readonly error: string }
  | { readonly ok: true; readonly state: "exempt"; readonly reason: string }
  | {
      readonly ok: true
      readonly state: "checked"
      readonly files: number
      readonly imports: number
      readonly problems: readonly string[]
    }

/** @returns the `DocumentedImports` check. */
export function createDocumentedImportsCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<DocumentedImportsReport>(
        result,
        "check-documented-imports",
        "DocumentedImports:",
      )
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok) {
        return {
          outcome: "fail",
          rationale: `DocumentedImports: ${report.error} Fix that, then run the check again.`,
        }
      }
      if (report.state === "exempt") {
        return { outcome: "pass", rationale: `DocumentedImports: ${report.reason}.` }
      }
      if (report.files === 0) {
        return {
          outcome: "fail",
          rationale:
            "DocumentedImports: read 0 files, so no documented import was checked. It reads the Markdown and code files git tracks; `git add` the package's files (a new repository tracks none), then run the check again.",
        }
      }
      if (report.problems.length === 0) {
        return {
          outcome: "pass",
          rationale: `DocumentedImports: all ${String(report.imports)} documented import(s) of this package, across ${String(report.files)} file(s), resolve through package.json "exports".`,
        }
      }
      return {
        outcome: "fail",
        rationale: [
          `DocumentedImports: ${String(report.problems.length)} documented import(s) do not resolve. Fix each:`,
          ...report.problems.map((problem) => `- ${problem}`),
        ].join("\n"),
      }
    },
  }
}
