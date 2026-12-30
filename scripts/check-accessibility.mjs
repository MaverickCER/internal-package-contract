// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `Accessibility` check (see checks/accessibility.ts). Runs pa11y over the built docs
// site in the working directory and prints one JSON envelope: `{ ok: true, value, pagesScanned, ... }`
// or `{ ok: false, error }`. The policy decides the verdict; a finding never makes this exit non-zero.
//
// What is read: the pages scripts/accessibility-pages.mjs resolves under docs/, each loaded over a
// file:// URL in a headless Chrome. Two runners judge each page, axe-core and HTML_CodeSniffer, because
// each finds problems the other does not. The pages are committed HTML, so nothing is built first.
//
// Where Chrome comes from: SECURITY.md's overrides recipe, which this package's own package.json
// follows, aliases pa11y's `puppeteer` to `puppeteer-core`, so an install downloads no browser and
// runs no install script (a supply-chain scanner flags install scripts). The search order: `PUPPETEER_EXECUTABLE_PATH` or
// `CHROME_PATH` when set, then the platform's usual install locations, then a PATH lookup. With
// none found, the pinned Chrome for Testing build is fetched on demand into
// node_modules/.cache/internal-package-contract/chrome, checked against the SHA-256 this package
// recorded for it (scripts/chrome/fetch.mjs), and reused while its executable is unchanged.
// `IPC_CHROME_FETCH=0` turns the fetch off. No Chrome is `{ ok: false }` with the error the
// policy records as the `Accessibility:no-chrome` degradation. Chrome runs with its sandbox off because a CI runner
// restricts the kernel feature the sandbox needs. Every page it loads is the package's own
// committed HTML.
//
// Three kinds of result are counted in the envelope and never failed on:
// - axe results that axe itself marks as needing manual review;
// - the nested-interactive result axe raises on TypeDoc's generated navigation tree;
// - HTML_CodeSniffer's duplicate-id report on an id named like an `Object.prototype` member.
// `pagesScanned` lets the policy tell a clean scan from a site that was not there to scan.

import pa11y from "pa11y"
import { sync as spawnSync } from "cross-spawn"
import { access } from "node:fs/promises"
import { join, relative } from "node:path"
import { pathToFileURL } from "node:url"
import { PAGES_AT_ONCE, mapWithLimit, resolvePages } from "./accessibility-pages.mjs"
import { fetchChrome, resolveChromeExecutable } from "./chrome/fetch.mjs"

const REPO_ROOT = process.cwd()
const DOCS_DIR = join(REPO_ROOT, "docs")

// The Chrome and Chromium install locations to try, in priority order, per platform. They are
// checked only when neither `PUPPETEER_EXECUTABLE_PATH` nor `CHROME_PATH` is set. The list covers
// the `ubuntu-latest` runner image (Google Chrome preinstalled) and the usual macOS and Linux
// paths.
const CANDIDATE_EXECUTABLE_PATHS = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ],
}

// The last resort, looked up on PATH: covers a Chromium installed somewhere the list above misses.
const PATH_LOOKUP_NAMES = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"]

async function getPathExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/**
 * Finds a Chrome or Chromium executable on this machine. `puppeteer-core` bundles no browser, so
 * one must be supplied (the module header says why it replaces `puppeteer`).
 * @returns The executable's absolute path, or `undefined` if none could be found.
 */
async function findChromeExecutable() {
  const override = process.env.PUPPETEER_EXECUTABLE_PATH ?? process.env.CHROME_PATH
  if (override && (await getPathExists(override))) return override

  const candidates = CANDIDATE_EXECUTABLE_PATHS[process.platform] ?? []
  for (const candidate of candidates) {
    if (await getPathExists(candidate)) return candidate
  }

  for (const name of PATH_LOOKUP_NAMES) {
    const which = spawnSync(process.platform === "win32" ? "where" : "which", [name], {
      encoding: "utf8",
    })
    const found = which.stdout?.split("\n")[0]?.trim()
    if (which.status === 0 && found) return found
  }

  return undefined
}

/** An axe result axe itself could not decide (its `incomplete` bucket). */
function getIsNeedsReview(issue) {
  return issue.runner === "axe" && issue.runnerExtras?.needsFurtherReview === true
}

/**
 * TypeDoc's own navigation tree puts each module's link inside its disclosure `<summary>`, which axe
 * reports as nested-interactive. TypeDoc's bundled script generates that markup. The link is the
 * entry's label, so removing it would break navigation. It is an upstream defect, so it is counted
 * rather than failed on. The same violation anywhere else in a page still fails.
 */
function getIsTypedocNavNestedInteractive(issue) {
  return (
    issue.runner === "axe" &&
    issue.code === "nested-interactive" &&
    /^#tsd-nav-container\b/.test(issue.selector ?? "")
  )
}

/**
 * HTML_CodeSniffer's duplicate-id rule (F77) tracks ids in a plain object. So an element whose id
 * names an `Object.prototype` member (TypeDoc's `#constructor` section) duplicates itself. Verified
 * by hand: the document has exactly one such id. Counted, not failed on.
 */
function getIsHtmlcsPrototypeIdFalsePositive(issue) {
  return (
    issue.runner === "htmlcs" &&
    /F77$/.test(issue.code ?? "") &&
    /Duplicate id attribute value "(constructor|__proto__|toString|valueOf|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString)"/.test(
      issue.message ?? "",
    )
  )
}

try {
  const { executablePath, fetchProblem } = await resolveChromeExecutable({
    findInstalled: findChromeExecutable,
    fetchPinned: () =>
      fetchChrome({
        cacheDir: join(REPO_ROOT, "node_modules", ".cache", "internal-package-contract", "chrome"),
        env: process.env,
      }),
  })
  if (executablePath === undefined) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        error: `no Chrome or Chromium on this machine, and none fetched: ${String(fetchProblem)}`,
      }),
    )
    process.exitCode = 0
  } else {
    const chromeLaunchConfig = {
      executablePath,
      // Chromium's sandbox needs kernel unprivileged user namespaces, which a GitHub Actions
      // runner's AppArmor profile restricts. Without these flags Chrome exits on launch and pa11y
      // produces no report. Safe here: every page is the consumer's committed HTML over a file://
      // URL, never untrusted content.
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    }

    const existingPages = await resolvePages(DOCS_DIR)

    // A few pages at a time: pa11y starts a Chrome per scan, and 40 at once can exhaust a runner's memory.
    const perPage = await mapWithLimit(existingPages, PAGES_AT_ONCE, async (path) => {
      const result = await pa11y(pathToFileURL(path).href, {
        chromeLaunchConfig,
        runners: ["axe", "htmlcs"],
      })
      // With more than one page scanned, a finding is actionable only if it names its page.
      const page = relative(REPO_ROOT, path)
      return result.issues.map((issue) => ({ ...issue, page }))
    })

    // `pagesScanned` separates "0 issues across N pages" from "0 pages to scan" (no built docs
    // site). Both leave `value` empty, and only the first is a clean pass. See resolvePages()
    // above.
    //
    // axe marks a result `needsFurtherReview` when it cannot decide. Typically that is a text
    // colour whose background it cannot read: text inside an `<svg>`, or partly covered by a sticky
    // element. The pa11y runner reports those as errors. They are set aside and counted instead (by
    // axe's own definition they are not failures), while every decided violation still fails. This
    // package's tests check the benchmark charts' colour pairs numerically
    // (benchmark-render-page.test.ts).
    const all = perPage.flat()
    const needsReview = all.filter(getIsNeedsReview)
    const upstream = all.filter(getIsTypedocNavNestedInteractive)
    const htmlcsBug = all.filter(getIsHtmlcsPrototypeIdFalsePositive)
    process.stdout.write(
      JSON.stringify({
        ok: true,
        value: all.filter(
          (issue) =>
            !getIsNeedsReview(issue) &&
            !getIsTypedocNavNestedInteractive(issue) &&
            !getIsHtmlcsPrototypeIdFalsePositive(issue),
        ),
        needsReview: needsReview.length,
        typedocNavNestedInteractive: upstream.length,
        htmlcsPrototypeIdFalsePositives: htmlcsBug.length,
        pagesScanned: existingPages.length,
      }),
    )
    process.exitCode = 0
  }
} catch (error) {
  process.stdout.write(
    JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }),
  )
  process.exitCode = 1
}
