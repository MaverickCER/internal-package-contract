// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `DocComments`: every public export has the doc comment a developer sees on hover and in
 * `documentation.json`.
 *
 * Reads: `package.json`, `docs/surface.json` and each entry's API model, the same model the documentation manifest is
 * built from: `.repo-contract/api-contract/<entry>/current.api.json`, which ApiContract rewrites from
 * the build on every run, or the committed `baseline.api.json` when there is no current one. Runs
 * after ApiContract. `scripts/check-doc-comments.mjs` applies the rules in
 * `scripts/documentation/check.mjs`.
 *
 * Fails when an export has no summary; when a function lacks an `@param` with text for a parameter,
 * `@returns` (unless it returns nothing) or an `@example` with a fenced code block; when a constant or a
 * class has no `@example` with a fenced code block; when a member of an exported interface has no summary;
 * when an optional property of an options type has no `@defaultValue` (an interface named `*Options`,
 * `*Props`, `*Config`, `*Settings`, `*Init` or `*Params`, or the type of a parameter named `options`,
 * `opts`, `config`, `settings`, `init`, `params`, `props` or `overrides` that no public function
 * returns); when a `@see` points at a repository-relative path (`specs/...`, `../docs/...`), which npm
 * readers cannot open; when, once the site is built (`docs/`, with the API site in `docs/api`), an
 * `https` `@see` or a `docs/site.json` `resources` link under the site's URL names no generated page or
 * anchor; when a text promises what a library cannot (`compliant`, `certified` and the like)
 * outside a negation or quotes. Fails when docs/surface.json has no `legalSurface` list, or the list
 * names no public export or property; when a listed one lacks `@legalConsiderations` or `@tradeoffs`;
 * and when either tag breaks its format (labels in order, a "Default and why:" line, a read date per
 * rule, at most 8 lines). Fails when
 * `package.json` is not JSON, since its exports cannot be read. Never warns.
 * Passes when the package does not export `./documentation.json`.
 *
 * Exceptions: none. Write the missing text in the source and run the contract again; the shipped
 * `documentation.json` follows the baseline, so run `internal-package-contract update-baseline` and
 * `generate` before a release.
 *
 * Runs in the consumer `contract` job and in both git hooks.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-doc-comments.mjs")

interface DocCommentsReport {
  readonly ok: boolean
  readonly state?: "absent" | "current" | "problem"
  readonly problems?: readonly string[]
}

/** @returns the `DocComments` check. */
export function createDocCommentsCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<DocCommentsReport>(
        result,
        "check-doc-comments",
        "DocComments:",
      )
      if (!envelope.ok) return envelope.result
      switch (envelope.value.state) {
        case "absent":
          return {
            outcome: "pass",
            rationale:
              "DocComments: the package does not export ./documentation.json, so its doc comments are not held to the manifest's rules.",
          }
        case "current":
          return {
            outcome: "pass",
            rationale: "DocComments: every public export is documented.",
          }
        default: {
          const problems = envelope.value.problems ?? []
          return {
            outcome: "fail",
            rationale: `DocComments: ${String(problems.length)} gap${problems.length === 1 ? "" : "s"}:\n${problems
              .map((problem) => `- ${problem}`)
              .join("\n")}\nWrite the missing text in the source and run the contract again.`,
          }
        }
      }
    },
  }
}
