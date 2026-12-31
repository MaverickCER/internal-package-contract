// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Accessibility`: the package's committed docs site has no WCAG 2 AA error.
 *
 * Reads: the HTML pages `scripts/accessibility-pages.mjs` resolves under `docs/`. pa11y scans each
 * in a headless Chrome, through `scripts/check-accessibility.mjs`. Chrome comes from
 * `PUPPETEER_EXECUTABLE_PATH` or `CHROME_PATH` when set, else the platform's usual install
 * locations, else a PATH lookup. With none found, the check fetches the pinned Chrome for Testing
 * build (`scripts/chrome/fetch.mjs`) into `node_modules/.cache/internal-package-contract/chrome`:
 * the archive must match the SHA-256 this package recorded, or it is deleted before it is
 * unpacked; on macOS the app's code signature is verified too; the copy is reused while its executable keeps the hash
 * written at install. `IPC_CHROME_FETCH=0` in the env the consumer passes turns the fetch off. It
 * runs when the check runs, never at install: installing this package runs no install script,
 * which a supply-chain scanner flags (SECURITY.md's overrides recipe keeps pa11y on
 * `puppeteer-core`, which downloads nothing).
 *
 * Fails on any pa11y finding of type `error`. Warns on `warning` findings when there is no error.
 * Drops `notice` findings. Fails when the scan script reports an error other than a missing
 * browser.
 *
 * Exceptions: none for a finding. Two degradations exist: no Chrome (`Accessibility:no-chrome`) and
 * no built site (`Accessibility:no-site`). Each warns locally. Under `--strict`, the CI default,
 * each fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The
 * record id is `environment:Accessibility:<code>`.
 *
 * Runs in the consumer `contract` job and in both git hooks. It reads `docs/api/` after the writers
 * regenerated it. IPC's own self-contract leaves it out: this repository builds no docs site.
 *
 * Limit: some results are counted but never failed on. Those are results axe marks for manual
 * review, TypeDoc's nested-interactive navigation result, and HTML_CodeSniffer's duplicate-id
 * result on prototype-named ids.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { judgeDegradation } from "./environment-exceptions.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const ACCESSIBILITY_SCRIPT = path.join(PACKAGE_ROOT, "scripts", "check-accessibility.mjs")

/**
 * One pa11y finding in the `--reporter json` shape, which pa11y publishes no TypeScript type for.
 * check-accessibility.mjs adds `page`, so a finding names the scanned page it is on.
 */
interface Pa11yFinding {
  readonly code: string
  readonly type: "error" | "warning" | "notice"
  readonly message: string
  readonly context: string | null
  readonly selector: string
  readonly page: string
}

type ToolResult<T> =
  | {
      readonly ok: true
      readonly value: T
      readonly pagesScanned: number
      readonly needsReview?: number
      readonly typedocNavNestedInteractive?: number
      readonly htmlcsPrototypeIdFalsePositives?: number
    }
  | { readonly ok: false; readonly error: string }

/**
 * The fix for an unlabelled TypeDoc search box: the bundled TypeDoc plugin labels it, and a package's own `plugin`
 * list replaces the bundled one instead of adding to it.
 */
export const TYPEDOC_PLUGIN_HINT =
  'TypeDoc\'s search box has no label, so the bundled plugin probably did not run. Run `npm run contract -- --checks TypeDocConfig` to see which "plugin" list drops it, then add "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label" to that list.'

/** @returns A single-line `page at selector [code]: message` summary. */
function formatFinding(finding: Pa11yFinding): string {
  return `${finding.page} at ${finding.selector} [${finding.code}]: ${finding.message}`
}

// "error" findings fail and "warning" findings warn. "notice" findings are too noisy to act on,
// so they leave the rationale. This matches repo-contract's own accessibility check.
export const ACCESSIBILITY_CHECK: CheckDefinitionConfig = {
  run: ["node", ACCESSIBILITY_SCRIPT],
  output: { format: "json" },
  policy: async ({ result }): Promise<PolicyResult> => {
    const envelope = parseToolEnvelope<ToolResult<readonly Pa11yFinding[]>>(
      result,
      "pa11y",
      "Accessibility: pa11y",
    )
    if (!envelope.ok) return envelope.result

    const evidence = envelope.value
    if (!evidence.ok) {
      if (evidence.error.startsWith("no system Chrome/Chromium executable found")) {
        return judgeDegradation({
          check: "Accessibility",
          code: "no-chrome",
          rationale: `Accessibility: ${evidence.error}`,
        })
      }
      return {
        outcome: "fail",
        rationale: `Accessibility: pa11y could not be evaluated: ${evidence.error} Fix that cause, then run \`internal-package-contract --checks Accessibility\`.`,
      }
    }

    // No built site (neither docs/index.html nor docs/api/index.html) is not a clean scan. pa11y
    // scanned nothing, so "0 issues" would be a false pass. A scan of N pages that finds 0 issues
    // still reports `pass` below.
    if (evidence.pagesScanned === 0) {
      return judgeDegradation({
        check: "Accessibility",
        code: "no-site",
        rationale:
          "Accessibility: no built docs site found to scan (looked for docs/index.html, docs/api/index.html).",
      })
    }

    const errors = evidence.value.filter((finding) => finding.type === "error")
    const warnings = evidence.value.filter((finding) => finding.type === "warning")

    if (errors.length > 0) {
      return {
        outcome: "fail",
        rationale: [
          `Accessibility: pa11y reported ${String(errors.length)} WCAG2AA error(s) across the scanned pages. Fix each one:`,
          ...errors.map((finding) => `- ${formatFinding(finding)}`),
          ...(errors.some((finding) => finding.selector === "#tsd-search-input")
            ? [TYPEDOC_PLUGIN_HINT]
            : []),
        ].join("\n"),
      }
    }

    if (warnings.length > 0) {
      return {
        outcome: "warn",
        rationale: [
          `Accessibility: pa11y reported 0 errors, but ${String(warnings.length)} warning(s). Fix each one the page allows:`,
          ...warnings.map((finding) => `- ${formatFinding(finding)}`),
        ].join("\n"),
      }
    }

    const setAside = evidence.needsReview ?? 0
    const nav = evidence.typedocNavNestedInteractive ?? 0
    const navNote =
      nav > 0
        ? ` ${String(nav)} nested-interactive result(s) in TypeDoc's generated navigation tree were set aside (an upstream TypeDoc defect: the module link is the entry's label).`
        : ""
    const htmlcs = evidence.htmlcsPrototypeIdFalsePositives ?? 0
    const htmlcsNote =
      htmlcs > 0
        ? ` ${String(htmlcs)} HTML_CodeSniffer duplicate-id result(s) for ids named like Object.prototype members (e.g. TypeDoc's #constructor) were set aside: the rule tracks ids in a plain object and reports them as duplicates of themselves.`
        : ""
    const note =
      (setAside > 0
        ? ` ${String(setAside)} axe result(s) that axe itself marks as needing manual review (it could not read the background behind the text, e.g. inside an SVG or under a sticky element) were set aside; the benchmark chart colour pairs are asserted numerically by internal-package-contract's own tests.`
        : "") +
      navNote +
      htmlcsNote
    return {
      outcome: "pass",
      rationale: `Accessibility: pa11y reported 0 WCAG2AA issues across the scanned pages (${String(evidence.value.length)} finding(s) total, all informational).${note}`,
    }
  },
}
