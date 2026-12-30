// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `DocsLinks` check (see checks/docs-links.ts). Runs two separate linkinator
// crawls and prints their combined `links` as one JSON envelope: `{ ok: true, value: { links, refused } }`.
// When linkinator could not run, it prints `{ ok: false, error }` and exits non-zero. The policy decides the verdict.
//
// The first crawl starts at README.md in Markdown mode and follows its relative links. The second
// starts at docs/ in HTML mode and descends into the site, including docs/api/** once generated.
// The Markdown crawl never reaches a link written in the site's own markup. Each crawl runs only
// when its start file exists. The options both crawls share are in scripts/docs-links-args.mjs.
//
// Every path is resolved against the working directory, the consumer's repository. linkinator is
// this package's own dependency, imported from here, so it resolves wherever the package is installed.
// Each request first passes the allowlist in scripts/docs-links-args.mjs; the envelope lists the
// URLs it kept linkinator from requesting as `refused`. A link to the package's own repository or Pages site that the
// local tree can answer is not requested: scripts/docs-links-own.mjs answers it from `git ls-files` and the built
// site, and the envelope carries it with `local: true` (and `reason` when it is broken). Any other own-repository link
// is requested and carries `own: true`. A link that answered is kept for the UTC day (see
// scripts/network-guard.mjs), so the next run, or a parallel one, does not request it again.

import { getLinkinatorOptions } from "./docs-links-args.mjs"
import {
  getIsAnsweredByTree,
  getIsOwnUrl,
  ownLinkResults,
  ownSite,
  getTrackedFiles,
} from "./docs-links-own.mjs"
import { getNetworkContext } from "./network-guard.mjs"
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"

/** @returns {Promise<number>} a port no one is listening on, for linkinator's local server. */
const getFreePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0))
    })
  })

const { cache } = getNetworkContext({ env: process.env })
const linkIdentity = (url) => `docs-link:${url}`

/** Every URL the allowlist kept linkinator from requesting, across both crawls. */
const REFUSED = new Set()

/** @returns {Record<string, unknown>} package.json in the working directory, or nothing when there is none to read. */
const getManifest = () => {
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8"))
  } catch {
    return {}
  }
}
// Outside a git repository there is no tracked list to answer from, so own links are requested like any other.
const TRACKED = getTrackedFiles(process.cwd())
const OWN = TRACKED === undefined ? undefined : ownSite(getManifest())
/** Every own link the tree answers, across both crawls. */
const ANSWERED = new Set()
const getAnsweredLocally = (href) => {
  if (OWN === undefined || !getIsAnsweredByTree(href, { root: process.cwd(), own: OWN }))
    return false
  ANSWERED.add(href)
  return true
}

async function runLinkinator(crawl) {
  try {
    const { LinkChecker } = await import("linkinator")
    const result = await new LinkChecker().check(
      getLinkinatorOptions(
        crawl,
        await getFreePort(),
        (href) => REFUSED.add(href),
        undefined,
        // A link that answered today is not asked again, by this run or by a parallel one.
        (href) => cache.lookup(linkIdentity(href)) !== undefined,
        getAnsweredLocally,
      ),
    )
    // Only a link that answered is kept; a broken or unreachable one is asked again on the next run.
    for (const { url, state } of result.links) {
      if (state === "OK" && url.startsWith("https://")) cache.store(linkIdentity(url), true)
    }
    // The fields the policy reads. A skipped link was never requested, so it is not reported as checked.
    const links = result.links
      .filter((link) => link.state !== "SKIPPED")
      .map(({ url, status, state, parent }) => ({
        url,
        status,
        state,
        parent,
        ...(OWN !== undefined && getIsOwnUrl(url, OWN) ? { own: true } : {}),
      }))
    return { ok: true, value: { links } }
  } catch (error) {
    return {
      ok: false,
      error: `linkinator could not run: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

// Each crawl's start path is a literal written here, never consumer config or document text. linkinator passes only
// its start paths to glob, with no option, so two moderate glob advisories cannot be reached through this check:
// GHSA-qxr8-q827-836c (`ignore` patterns) and GHSA-ph72-6qx5-m2gq (`includeChildMatches`).
// test/docs-links-source.test.ts holds the start paths to literals.
const CRAWLS = []

if (existsSync(path.join(process.cwd(), "README.md"))) {
  CRAWLS.push(await runLinkinator({ path: "README.md", recurse: true, markdown: true }))
}

// `recurse`: by default linkinator crawls only the given start file. Without it, this would check docs/index.html
// alone and never reach the generated docs/api/**.
if (existsSync(path.join(process.cwd(), "docs", "index.html"))) {
  CRAWLS.push(await runLinkinator({ path: "docs", recurse: true }))
}

const FAILED = CRAWLS.find((c) => !c.ok)
if (FAILED) {
  process.stdout.write(JSON.stringify(FAILED))
  process.exitCode = 1
} else {
  const local =
    OWN === undefined || TRACKED === undefined
      ? []
      : ownLinkResults([...ANSWERED].sort(), { root: process.cwd(), tracked: TRACKED, own: OWN })
  const links = [...CRAWLS.flatMap((c) => c.value.links ?? []), ...local]
  process.stdout.write(JSON.stringify({ ok: true, value: { links, refused: [...REFUSED].sort() } }))
  process.exitCode = 0
}
