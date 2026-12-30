// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// DocsLinks checks a link to the package's own repository or its GitHub Pages site against the local tree instead of
// requesting it. A fetch fails while the repository is private or before its default branch holds the files (every
// first release), and passes for a file renamed since the docs were built; the local tree answers both correctly.
//
// Own repository: the owner and name in package.json "repository". A `github.com/<owner>/<repo>/blob/<ref>/<path>`
// link must name a file git tracks (`git ls-files`, letter case exact, as git hosts match it), a `tree` link a folder
// holding one, and a `raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>` link a file. The ref is not checked: a
// link built from a commit is judged against the committed tree. A `#L<n>` or `#L<n>-L<m>` anchor must fall within the
// file's lines. Own Pages site: `https://<owner>.github.io/<repo>/`, and package.json "homepage" when it is on
// github.io; a page there must exist in the built site under docs/ (a path ending in `/` means its index.html). A
// Pages file git ignores and the built site lacks (coverage.json and badge data CI writes after the check) is
// requested instead, since the tree cannot answer for it.
// Every other link is requested. An own-repository link the tree cannot answer (its releases, a workflow badge, the
// repository root) is requested too and marked `own`, so the check can tell a private or first-release repository
// that answered no one from a foreign page that is gone.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

/**
 * @param {unknown} repository - package.json "repository": `owner/repo`, `github:owner/repo`, a GitHub URL, or
 *   `{ url }`.
 * @returns {{ owner: string, repo: string } | undefined} the GitHub owner and repository it names.
 */
export function getGithubRepository(repository) {
  // A missing url is matched as "undefined", which neither form below accepts.
  const raw = String(typeof repository === "string" ? repository : Object(repository).url)
  const short = /^(?:github:)?([A-Za-z0-9-]+)\/([\w.-]+?)(?:\.git)?$/u.exec(raw)
  const url =
    /^(?:git\+)?(?:https?|ssh|git):\/\/(?:git@)?github\.com[/:]([A-Za-z0-9-]+)\/([\w.-]+?)(?:\.git)?\/?$/iu.exec(
      raw,
    )
  const found = short ?? url
  return found === null ? undefined : { owner: String(found[1]), repo: String(found[2]) }
}

/**
 * @param {Record<string, unknown>} manifest - package.json.
 * @returns {{ owner: string, repo: string, pages: string[] } | undefined} the repository, and each origin-and-path
 *   prefix of its Pages site, without a trailing slash.
 */
export function ownSite(manifest) {
  const repository = getGithubRepository(manifest["repository"])
  if (repository === undefined) return undefined
  const pages = [`https://${repository.owner.toLowerCase()}.github.io/${repository.repo}`]
  try {
    const url = new URL(String(manifest["homepage"]))
    if (url.protocol === "https:" && url.hostname.endsWith(".github.io"))
      pages.push(`${url.origin}${url.pathname}`.replace(/\/+$/u, ""))
  } catch {
    // No homepage, or one that is not a URL, names no Pages site.
  }
  return { ...repository, pages: [...new Set(pages)] }
}

/**
 * @param {string} href - a link.
 * @param {{ owner: string, repo: string, pages: string[] }} own - from {@link ownSite}.
 * @returns {{ kind: "blob" | "tree" | "raw" | "pages", path: string, fragment: string } | undefined} what it names in
 *   the local tree, or undefined for a link that is not to the package's own files.
 */
export function ownTarget(href, own) {
  let url
  try {
    url = new URL(href)
  } catch {
    return undefined
  }
  if (url.protocol !== "https:") return undefined
  const fragment = decodeURIComponent(url.hash.slice(1))
  const parts = url.pathname
    .split("/")
    .slice(1)
    .map((part) => decodeURIComponent(part))
  const getSame = (owner, repo) =>
    owner.toLowerCase() === own.owner.toLowerCase() &&
    repo?.toLowerCase() === own.repo.toLowerCase()
  if (
    url.hostname === "github.com" &&
    getSame(parts[0], parts[1]) &&
    (parts[2] === "blob" || parts[2] === "tree")
  ) {
    if (parts.length < 4) return undefined
    return { kind: parts[2], path: parts.slice(4).join("/"), fragment }
  }
  if (
    url.hostname === "raw.githubusercontent.com" &&
    getSame(parts[0], parts[1]) &&
    parts.length > 3
  )
    return { kind: "raw", path: parts.slice(3).join("/"), fragment }
  const bare = `${url.origin}${url.pathname}`
  for (const prefix of own.pages) {
    if (bare === prefix || bare.startsWith(`${prefix}/`)) {
      const rest = decodeURIComponent(bare.slice(prefix.length + 1))
      return {
        kind: "pages",
        path: rest === "" || rest.endsWith("/") ? `${rest}index.html` : rest,
        fragment,
      }
    }
  }
  return undefined
}

/**
 * @param {{ kind: "blob" | "tree" | "raw" | "pages", path: string, fragment: string }} target - from {@link ownTarget}.
 * @param {{ root: string, tracked: ReadonlySet<string> }} tree - the package root and the files git tracks, relative
 *   with `/`.
 * @returns {string | undefined} why the link is broken, with what to do, or undefined when it holds.
 */
export function ownTargetProblem(target, { root, tracked }) {
  if (target.kind === "pages") {
    const file = path.join(root, "docs", ...target.path.split("/"))
    return existsSync(file) && statSync(file).isFile()
      ? undefined
      : `docs/${target.path} is not in the built site. Build the docs, or point the link at a page the site has.`
  }
  if (target.kind === "tree") {
    const folder = target.path.replace(/\/+$/u, "")
    const holds = folder === "" || [...tracked].some((file) => file.startsWith(`${folder}/`))
    return holds
      ? undefined
      : `${folder} is not a folder git tracks. Point the link at a folder in the repository, or commit the folder.`
  }
  if (!tracked.has(target.path)) {
    return `${target.path} is not a file git tracks (letter case counts). Point the link at a file in the repository, or commit the file.`
  }
  const lines = /^L(\d+)(?:-L(\d+))?$/u.exec(target.fragment)
  if (lines !== null) {
    const last = Number(lines[2] ?? lines[1])
    const count = readFileSync(path.join(root, ...target.path.split("/")), "utf8").split(
      "\n",
    ).length
    if (last > count)
      return `${target.path} has ${String(count)} line(s), so #${target.fragment} points past its end. Point the anchor at a line the file has.`
  }
  return undefined
}

/**
 * @param {string} href - a link.
 * @param {{ owner: string, repo: string, pages: string[] }} own - from {@link ownSite}.
 * @returns {boolean} whether it points into the package's own repository or Pages site, mapped to the tree or not.
 */
export function getIsOwnUrl(href, own) {
  if (ownTarget(href, own) !== undefined) return true
  let url
  try {
    url = new URL(href)
  } catch {
    return false
  }
  const [owner, repo] = url.pathname.split("/").slice(1)
  return (
    (url.hostname === "github.com" || url.hostname === "raw.githubusercontent.com") &&
    owner.toLowerCase() === own.owner.toLowerCase() &&
    repo?.replace(/\.git$/u, "").toLowerCase() === own.repo.toLowerCase()
  )
}

/**
 * @param {string} root - the package root.
 * @returns {Set<string> | undefined} every file git tracks, relative with `/`; undefined outside a git repository,
 *   where own links are requested instead.
 */
export function getTrackedFiles(root) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: Infinity,
  })
  // Each name ends with a NUL, so the last piece is empty.
  return listed.status === 0 ? new Set(listed.stdout.split("\0").slice(0, -1)) : undefined
}

/**
 * @param {string} href - a link.
 * @param {{ root: string, own: { owner: string, repo: string, pages: string[] } }} tree - the package root and its
 *   own repository.
 * @returns {boolean} whether the local tree answers it: an own link {@link ownTarget} maps, except a Pages file that
 *   git ignores and the built site lacks, which something writes after the check and only a request can answer.
 */
export function getIsAnsweredByTree(href, { root, own }) {
  const target = ownTarget(href, own)
  if (target === undefined) return false
  if (target.kind !== "pages") return true
  const relative = `docs/${target.path}`
  if (existsSync(path.join(root, ...relative.split("/")))) return true
  return spawnSync("git", ["check-ignore", "-q", "--", relative], { cwd: root }).status !== 0
}

/**
 * @param {readonly string[]} hrefs - own links {@link ownTarget} maps to the tree.
 * @param {{ root: string, tracked: ReadonlySet<string>, own: { owner: string, repo: string, pages: string[] } }} tree -
 *   the package root, the files git tracks and the package's own repository.
 * @returns {{ url: string, state: "OK" | "BROKEN", status: number, local: true, reason?: string }[]} each link in the
 *   shape linkinator reports, `local` since the tree answered it, with why a broken one is broken.
 */
export function ownLinkResults(hrefs, { root, tracked, own }) {
  return hrefs.flatMap((url) => {
    const target = ownTarget(url, own)
    if (target === undefined) return []
    const reason = ownTargetProblem(target, { root, tracked })
    return reason === undefined
      ? [{ url, state: "OK", status: 200, local: true }]
      : [{ url, state: "BROKEN", status: 404, local: true, reason }]
  })
}
