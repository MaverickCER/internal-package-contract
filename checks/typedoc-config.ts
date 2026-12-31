// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `TypeDocConfig`: the API site keeps what the standard adds to TypeDoc.
 *
 * Reads: every TypeDoc JSON configuration a build of the package can use: each `typedoc*.json` or `typedoc*.jsonc`
 * at the root or under `.config/` (`typedoc.json`, `typedoc.markdown.json` and the like), and each file a
 * package.json script passes with `--options`. Each is followed through every file it `extends`, as TypeDoc follows
 * them, through `scripts/check-typedoc-config.mjs`, and judged on its own. A list option replaces the list it
 * extends, so the effective `plugin`, `blockTags` and `excludeInternal` are those of the last file that sets them.
 *
 * Fails when any configuration's effective `plugin` list does not load `typedoc-a11y-search-label` (the search box's accessible
 * name), `typedoc-a11y-landmarks` (the main landmark, skip links, heading levels and version banner) or `typedoc-legal-notice` (the "This is not legal advice" line after each `@legalConsiderations` block);
 * when the effective `blockTags` leaves out a tag the standard's doc comments use (`@param`, `@returns`,
 * `@example`, `@remarks`, `@defaultValue`, `@deprecated`, `@see`, `@throws`, `@typeParam`, `@error`,
 * `@legalConsiderations`, `@tradeoffs`); when the effective `excludeInternal` is false or no file in the chain sets it
 * (the API site and report then publish exports tagged `@internal`, which a build with `stripInternal` leaves out of
 * the types); when `GUIDE.md`, `SECURITY.md`, `PRIVACY.md`, a `docs/*.md` or a
 * `docs/migrations/*.md` exists and no effective `projectDocuments` glob covers it (TypeDoc resolves each glob
 * against the folder of the file that declares it, so the bundled configuration cannot hold them; the
 * scaffolded `typedoc.json` lists `{GUIDE,SECURITY,PRIVACY}.md` and `docs/{*,migrations/*}.md`); when a
 * project document links by a relative path to an existing file that is not one (TypeDoc copies it to
 * `media/`); when a `tsdoc.json` sits beside the tsconfig a configuration reads (its `tsconfig` option, or the
 * package root), since TypeDoc then replaces `blockTags` with that file's tags and warns, so a build that treats
 * warnings as errors cannot pass (the message names any block tag it defines that the bundled list lacks); when a
 * file is not JSON, extends one that cannot be found or extends
 * itself; and when the options live only in a JavaScript configuration it cannot read. Each message names the file
 * whose list drops the entry. Never warns. Passes when the package has no TypeDoc configuration.
 *
 * A project document is published at `<site>/api/documents/<file name without extension>.html`.
 *
 * Exceptions: none. Extend `@maverickcer/internal-package-contract/config/typedoc`, copy the bundled list into any `plugin`
 * or `blockTags` of your own, and leave `excludeInternal` unset so the bundled `true` holds.
 *
 * Runs in the consumer `contract` job and in both git hooks.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-typedoc-config.mjs")

interface TypeDocConfigReport {
  readonly ok: true
  readonly state: "absent" | "current" | "problem"
  readonly file?: string
  /** Each configuration judged, relative to the package. */
  readonly files?: readonly string[]
  readonly problems?: readonly string[]
}

/** @returns the `TypeDocConfig` check. */
export function createTypedocConfigCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<TypeDocConfigReport>(
        result,
        "check-typedoc-config",
        "TypeDocConfig:",
      )
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (report.state === "absent")
        return {
          outcome: "pass",
          rationale:
            "TypeDocConfig: the package has no typedoc.json, so it builds no API site to check.",
        }
      const problems = report.problems ?? []
      if (report.state === "current" && problems.length === 0)
        return {
          outcome: "pass",
          rationale: `TypeDocConfig: each configuration (${String(report.file)}) loads every bundled plugin, keeps the standard's block tags and leaves out exports tagged @internal.`,
        }
      return {
        outcome: "fail",
        rationale: [
          `TypeDocConfig: ${String(problems.length)} problem${problems.length === 1 ? "" : "s"}. Fix each one in typedoc.json:`,
          ...problems.map((problem) => `- ${problem}`),
        ].join("\n"),
      }
    },
  }
}
