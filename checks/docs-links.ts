// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `DocsLinks`: no local link in the docs is broken, and every external one was reachable or is
 * accepted.
 *
 * Reads: the relative-link graph from `README.md`, in Markdown mode, and the site under `docs/`, in
 * HTML mode, `docs/api/` included once generated. Those are two linkinator crawls run by
 * `scripts/check-docs-links.mjs`. Each crawl runs only when its start file exists.
 *
 * Fails on a local link linkinator reports broken that does not exist on disk as a file or
 * directory. A bare directory link is fine: git hosts render it. Fails when linkinator could not
 * run or printed no JSON. Passes with neither `README.md` nor `docs/index.html`.
 *
 * Own repository: a link to the package's own GitHub repository (package.json `repository`) or its Pages site is
 * checked against the local tree, not requested (`scripts/docs-links-own.mjs`). A `blob` or `raw` link must name a
 * file `git ls-files` lists, letter case exact; a `tree` link a folder holding one; a `#L<n>` anchor a line the file
 * has; a Pages link a page in the built site under `docs/`. The ref in the link is not checked. A broken one fails as
 * a local link, with what to do. A request would fail while the repository is private or before its default branch
 * holds the files (every first release), and would pass a link to a file renamed since.
 *
 * Own repository, not in the tree: a link to the repository's releases, a workflow badge or the repository root is
 * requested, and so is a Pages file git ignores and the built site lacks (badge data CI writes after the check). When it does not answer, the result is "not verified", code `own-repository`, naming each URL, with no
 * record per URL; in a release run it fails. The trade-off: a private or first-release repository answers no one, so
 * failing there would block every such run on a link that may well be right, and a record per URL would accept it for
 * good; leaving it not verified until the release run checks it again catches a link that is truly dead before
 * anything is published, at the cost of a pre-release run that passes with it unchecked.
 *
 * Not verified: an external link that answered HTTP 429 was rate limited, which says nothing about whether the page
 * exists. With no other unreachable link, the result is "not verified", code `rate-limited`, naming each URL; the
 * summary counts it on its own and it does not fail the run. In a release run (`IPC_RELEASE=1` in the env the
 * consumer passes) a rate-limited link fails, so nothing is published on a link nobody checked.
 *
 * Exceptions: none for a local link. Each other unreachable external link is a degradation
 * `DocsLinks:<url>`. It warns locally. Under `--strict`, the CI default, it fails unless
 * `.repo-contract/exceptions/environment.json` holds a complete record. The record id is
 * `environment:DocsLinks:<url>`, one per URL.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 *
 * Requests: a document is untrusted input, so linkinator requests only its own local server and https
 * URLs on the default port of a public domain name, redirect targets included
 * (`scripts/docs-links-args.mjs`). Every other URL is not requested; the result names each one, and
 * it is not counted as checked.
 */
import { existsSync } from "node:fs"
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { judgeDegradation } from "./environment-exceptions.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"
import type { Env } from "./shared.js"
import { getIsReleaseRun, createUnverifiedResult } from "./unverified.js"

const DOCS_LINKS_SCRIPT = path.join(PACKAGE_ROOT, "scripts", "check-docs-links.mjs")

interface LinkinatorLink {
  readonly url: string
  readonly status?: number
  readonly state: "OK" | "BROKEN" | "SKIPPED"
  readonly parent?: string
  /** The scan script answered it from the local tree; set only on a link to the package's own repository or site. */
  readonly local?: boolean
  /** Why a link answered from the local tree is broken, with what to do. */
  readonly reason?: string
  /** It points into the package's own repository, though the tree could not answer it, so it was requested. */
  readonly own?: boolean
}
interface LinkinatorReport {
  readonly links?: readonly LinkinatorLink[]
  readonly refused?: readonly string[]
}
type ToolResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string }

/**
 * @param result - what the scan script printed and how it ended.
 * @returns the report linkinator made, or the failure that says why there is none.
 */
function readReport(result: Parameters<typeof parseToolEnvelope>[0]):
  | {
      readonly ok: true
      readonly links: readonly LinkinatorLink[]
      readonly refused: readonly string[]
    }
  | { readonly ok: false; readonly result: PolicyResult } {
  const envelope = parseToolEnvelope<ToolResult<LinkinatorReport>>(
    result,
    "linkinator",
    "Docs (links): linkinator",
  )
  if (!envelope.ok) return envelope

  const evidence = envelope.value
  if (!evidence.ok) {
    return {
      ok: false,
      result: {
        outcome: "fail",
        rationale: `Docs (links): linkinator could not be evaluated: ${evidence.error} Fix that, then run the check again.`,
      },
    }
  }

  const value = evidence.value
  if (!value || !Array.isArray(value.links)) {
    return {
      ok: false,
      result: {
        outcome: "fail",
        rationale:
          "Docs (links): linkinator produced invalid JSON. Run linkinator by hand and fix what it prints.",
      },
    }
  }
  return {
    ok: true,
    links: value.links,
    refused: Array.isArray(value.refused) ? value.refused : [],
  }
}

/**
 * @param env - the environment the consumer passes; `IPC_RELEASE=1` makes this a release run.
 * @returns the `DocsLinks` check.
 */
export function createDocsLinksCheck(env: Env): CheckDefinitionConfig {
  return {
    run: ["node", DOCS_LINKS_SCRIPT],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const hasReadme = existsSync(path.join(process.cwd(), "README.md"))
      const hasDocsSite = existsSync(path.join(process.cwd(), "docs", "index.html"))
      if (!hasReadme && !hasDocsSite) {
        return { outcome: "pass", rationale: "Docs (links): no README.md or docs/index.html." }
      }

      const report = readReport(result)
      if (!report.ok) return report.result
      const { links, refused } = report
      const notRequested =
        refused.length === 0
          ? ""
          : ` Not requested, since only https URLs on the default port of a public domain name are: ${refused.join(", ")}.`
      const getIsExternal = (url: string): boolean => /^https?:\/\//i.test(url)
      // linkinator reports a bare directory link (`specs/decisions/`) as a 404
      // even though every git host renders it. Treat any local link that exists
      // on disk (file or dir), after stripping a `#anchor`/`?query`, as fine.
      const getExistsLocally = (url: string): boolean => {
        // Stryker disable Regex: two of this line's mutants are equivalent, hand-verified (one at a
        // time, every test in docs-links.test.ts still passes unchanged): Stryker's per-line
        // disable can't separate them from a third, genuinely-killable mutant on this same regex
        // literal (dropping the leading `^` anchor from `/^\.?\//`, covered by the "strips only a
        // LEADING './' or '/'" test above), so that one loses its mutation-score credit too:
        //  - dropping the `$` anchor from `/[#?].*$/` is unobservable for any url this check will
        //    ever see. Every realistic and every tested url has no embedded newline. There `.*`
        //    already consumes to the end of the string, so `$` adds no constraint. An embedded
        //    newline makes the two diverge, but both variants then leave a stray "\n" on `rel`.
        //    That never matches a real filename, so `getExistsLocally` cannot tell them apart.
        //  - `path.join` (below) drops a leading "/" whether or not `/^\.?\//` stripped it:
        //    `path.join(cwd, "/x")` === `path.join(cwd, "x")`. So making the dot in `/^\.?\//`
        //    mandatory (`/^\.\//`) never changes what `existsSync` resolves.
        const rel = decodeURIComponent(url.replace(/[#?].*$/, "")).replace(/^\.?\//, "")
        // Stryker restore Regex
        return rel.length > 0 && existsSync(path.join(process.cwd(), rel))
      }
      // linkinator reports a #fragment that names no element as BROKEN with the page's own status (2xx): the page
      // exists, so existsLocally would let it through. Only a link whose page itself failed is let through.
      const getFragmentMissing = (l: LinkinatorLink): boolean =>
        Math.floor(Number(l.status) / 100) === 2
      const broken = links.filter(
        (l) => l.state === "BROKEN" && (getFragmentMissing(l) || !getExistsLocally(l.url)),
      )
      // A link the local tree answered is a local link, whatever its URL.
      const brokenLocal = broken.filter((l) => l.local === true || !getIsExternal(l.url))
      // With no broken local link, every broken one is external.
      if (brokenLocal.length === 0) {
        const counts = `0 broken local link(s) across ${String(links.length)} checked`
        const base = `Docs (links): ${counts}`
        // HTTP 429 means "slow down", not "this page is gone": the page was not checked, so it is "not verified" (a
        // fail in a release run), with no record per URL. Anything else linkinator could not reach (a bot wall, a
        // timeout) is a degradation, accepted per URL by `environment:DocsLinks:<url>`.
        const rateLimited = new Set(broken.filter((l) => l.status === 429).map((l) => l.url))
        // An own-repository link that did not answer is "not verified" too (see the header for the trade-off).
        const ownSilent = new Set(
          broken.filter((l) => l.own === true && l.status !== 429).map((l) => l.url),
        )
        const urls = [...new Set(broken.map((l) => l.url))].filter(
          (u) => !rateLimited.has(u) && !ownSilent.has(u),
        )
        const limitedPart = `${String(rateLimited.size)} external link(s) answered HTTP 429, so whether they exist was not checked: ${[...rateLimited].join(", ")}`
        const also = `${urls.length > 0 ? ` Also unreachable: ${urls.join(", ")}.` : ""}${notRequested}`
        if (ownSilent.size > 0 && (urls.length === 0 || getIsReleaseRun(env))) {
          return createUnverifiedResult({
            env,
            check: "DocsLinks",
            code: "own-repository",
            rationale: `${counts}; ${String(ownSilent.size)} link(s) to the package's own repository did not answer, so whether they exist was not checked (a private repository, or one whose default branch does not hold them yet, answers no one): ${[...ownSilent].join(", ")}${rateLimited.size > 0 ? `; ${limitedPart}` : ""}.${also}`,
          })
        }
        const limitedNote = `${String(rateLimited.size)} rate limited, HTTP 429`
        const ownNote = `${String(ownSilent.size)} own-repository link(s) did not answer`
        if (rateLimited.size > 0 && (urls.length === 0 || getIsReleaseRun(env))) {
          return createUnverifiedResult({
            env,
            check: "DocsLinks",
            code: "rate-limited",
            rationale: `${counts}; ${limitedPart}.${also}`,
          })
        }
        if (urls.length === 0) {
          return { outcome: "pass", rationale: `${base}.${notRequested}` }
        }
        return judgeDegradation({
          check: "DocsLinks",
          codes: urls,
          rationale: `${base} (${String(urls.length)} external link(s) unreachable: ${urls.join(", ")}${rateLimited.size > 0 ? `; ${limitedNote}` : ""}${ownSilent.size > 0 ? `; ${ownNote}` : ""}).${notRequested}`,
        })
      }

      return {
        outcome: "fail",
        rationale: [
          `Docs (links): ${String(brokenLocal.length)} broken local link(s). Fix each link:`,
          ...brokenLocal.map(
            (l) =>
              `- ${l.url}${l.parent ? ` (from ${l.parent})` : ""}: ${
                l.reason !== undefined
                  ? l.reason
                  : getFragmentMissing(l)
                    ? 'the page has no element with this id. Point the link at an id the page has (TypeDoc gives a heading that is all code span the id "_"), or make the heading plain text.'
                    : `HTTP ${String(l.status ?? "?")}`
              }`,
          ),
          ...(notRequested === "" ? [] : [notRequested.trim()]),
        ].join("\n"),
      }
    },
  }
}

/** The `DocsLinks` check outside a release run. `createStandardChecks` builds it from the consumer's env instead. */
export const DOCS_LINKS_CHECK: CheckDefinitionConfig = createDocsLinksCheck({})
