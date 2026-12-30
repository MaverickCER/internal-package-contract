// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `LandingPage`: the committed landing page is what `docs/site.json` generates, and that content
 * meets the bar.
 *
 * Reads: `docs/site.json`, and the committed `docs/index.html`, `brief.html`, `styles.css` and
 * `script.js`. `scripts/check-landing-page.mjs` runs `site --check` in-process;
 * `scripts/site/validate.mjs` judges the content.
 *
 * Fails when the content fails validation, among it a `description` or `hero.heading` whose first sentence is over
 * 25 words. Fails when a generated file differs from what the
 * content produces now. Never warns. Passes with no `docs/site.json`.
 *
 * Exceptions: none. Run `internal-package-contract site` and commit the result.
 *
 * Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out:
 * this package is private and has no site content.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-landing-page.mjs")

interface LandingReport {
  readonly ok: boolean
  readonly state?: "absent" | "current" | "problem"
  readonly message?: string
}

/** @returns the `LandingPage` check. */
export function createLandingPageCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<LandingReport>(
        result,
        "check-landing-page",
        "LandingPage:",
      )
      if (!envelope.ok) return envelope.result
      switch (envelope.value.state) {
        case "absent":
          return {
            outcome: "pass",
            rationale:
              "LandingPage: no docs/site.json, so this package has no generated landing page to check.",
          }
        case "current":
          return {
            outcome: "pass",
            rationale:
              "LandingPage: docs/site.json meets the bar and the generated files are current.",
          }
        default:
          return {
            outcome: "fail",
            rationale: `LandingPage: ${envelope.value.message ?? "the landing page could not be checked. Run `internal-package-contract site --check` to see why."}`,
          }
      }
    },
  }
}
