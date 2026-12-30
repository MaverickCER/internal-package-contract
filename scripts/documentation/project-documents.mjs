// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The project documents of a TypeDoc API site: the Markdown guides TypeDoc renders as pages of the site
// (`<site>/api/documents/<name>.html`) instead of copying them to `media/`. TypeDoc 0.28.20 reads `projectDocuments`
// as globs relative to the folder of the configuration file that declares them (`createGlobString(configPath, glob)`
// in dist/node-utils.js), names each document after its file (`addDocument(parent, file, basename(file) without its
// extension)` in dist/index.js) and writes its page under `documents/` with the name passed through
// `createNormalizedUrl`.

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { getIsStrykerSandboxName } from "../stryker-sandbox.mjs"

/** The glob a package writes in `typedoc.json` to publish the files below as documents. */
export const PROJECT_DOCUMENT_GLOBS = ["{GUIDE,SECURITY,PRIVACY}.md", "docs/{*,migrations/*}.md"]

/** What each wildcard matches: `*` and `?` stay inside one folder name, `**` crosses folders. */
const WILDCARDS = new Map([
  ["**/", "(?:.*/)?"],
  ["**", ".*"],
  ["*", "[^/]*"],
  ["?", "[^/]"],
])

/**
 * @param {string} glob - a glob as TypeDoc reads one: `*`, `**`, `?` and `{a,b}`.
 * @returns {RegExp} the expression that matches a whole POSIX path the glob matches.
 */
export function getGlobToRegExp(glob) {
  let depth = 0
  const source = glob.replace(/\*\*\/?|[*?{},.+^$()|[\]\\]/gu, (token) => {
    if (token === "{") {
      depth += 1
      return "(?:"
    }
    if (token === "}" && depth > 0) {
      depth -= 1
      return ")"
    }
    if (token === ",") return depth > 0 ? "|" : ","
    return WILDCARDS.get(token) ?? `\\${token}`
  })
  return new RegExp(`^${source}$`, "u")
}

/**
 * @param {string} file - an absolute path.
 * @param {string[]} globs - absolute globs.
 * @returns {boolean} whether any of them matches the file.
 */
export function getMatchesAny(file, globs) {
  const posix = file.split(path.sep).join("/")
  return globs.some((glob) => getGlobToRegExp(glob.split(path.sep).join("/")).test(posix))
}

/**
 * @param {string} name - a document's name.
 * @returns {string} the name as TypeDoc writes it into a URL: ASCII letters, digits and `( ) + , - . _` stay, as does
 *   any code point from 160 up that is not a surrogate; every other character becomes `_`.
 */
export function getNormalizedUrlName(name) {
  return [...name]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0
      if (/[A-Za-z0-9()+,\-._]/u.test(char)) return char
      return code >= 160 && !(code >= 0xd800 && code <= 0xdfff) ? char : "_"
    })
    .join("")
}

/**
 * @param {string} file - a project document's path.
 * @returns {string} its name on the site: the file name without its last extension.
 */
export function getDocumentName(file) {
  return path.basename(file).replace(/\.[^.]+$/u, "")
}

/**
 * @param {string} site - the site's base URL, such as `https://example.com`.
 * @param {string} file - a project document's path.
 * @returns {string} where the API site publishes it: `<site>/api/documents/<name>.html`.
 */
export function getDocumentUrl(site, file) {
  return `${site.replace(/\/+$/u, "")}/api/documents/${getNormalizedUrlName(getDocumentName(file))}.html`
}

/** Folders a scan for Markdown never enters. */
const SKIPPED = new Set(["node_modules", ".git", "dist"])

/**
 * @param {string} root - the package.
 * @returns {{ files: string[], ignored: string[], fromGit: boolean }} the Markdown files git tracks or would track
 *   (`git ls-files --cached --others --exclude-standard`), absolute, and those on disk it ignores; outside a git
 *   repository, every Markdown file on disk, with `fromGit` false and no file known to be ignored.
 */
export function getMarkdownListing(root) {
  const onDisk = getMarkdownFiles(root)
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: Infinity },
  )
  if (listed.status !== 0) return { files: onDisk, ignored: [], fromGit: false }
  const tracked = new Set(listed.stdout.split("\0").map((file) => path.join(root, file)))
  return {
    files: onDisk.filter((file) => tracked.has(file)),
    ignored: onDisk.filter((file) => !tracked.has(file)),
    fromGit: true,
  }
}

/**
 * @param {string} root - the package.
 * @returns {string[]} every Markdown file on disk under it, absolute, without dependencies, build output and the
 *   generated API site under `docs/api` and `docs/api-report`.
 */
export function getMarkdownFiles(root) {
  /** @type {string[]} */
  const found = []
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        const generated =
          ["api", "api-report"].includes(entry.name) && path.basename(dir) === "docs"
        if (!SKIPPED.has(entry.name) && !getIsStrykerSandboxName(entry.name) && !generated)
          walk(full)
      } else if (entry.isFile() && entry.name.endsWith(".md")) found.push(full)
    }
  }
  if (existsSync(root)) walk(root)
  return found
}

/**
 * @param {string} markdown - a Markdown document.
 * @returns {string[]} each relative link target in it, outside code: inline links and images, and reference
 *   definitions. Links with a scheme, a leading `/` or only a fragment are not relative files and are left out; a
 *   fragment or query on a target is cut.
 */
export function getRelativeLinks(markdown) {
  let fence = ""
  /** @param {string} line @returns whether the line is outside a fence, which it may open or close. */
  const getIsOutside = (line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
    if (fence !== "") {
      if (marker?.charAt(0) === fence) fence = ""
      return false
    }
    if (marker === undefined) return true
    fence = marker.charAt(0)
    return false
  }
  const prose = markdown
    .split("\n")
    .filter(getIsOutside)
    .map((line) => line.replace(/(`+)[^`]*?\1/gu, ""))
    .join("\n")
  const targets = [
    ...[...prose.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/gu)].map(
      (match) => /** @type {string} */ (match[1]),
    ),
    ...[...prose.matchAll(/^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+["'(].*)?$/gmu)].map(
      (match) => /** @type {string} */ (match[1]),
    ),
  ]
  return targets
    .filter((target) => !/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/|#)/u.test(target))
    .map((target) => target.replace(/[?#].*/u, ""))
    .filter((target) => target !== "")
}

/**
 * @param {string} root - the package.
 * @param {string[]} globs - the effective `projectDocuments` globs, absolute.
 * @returns {string[]} one problem for each relative link, from a project document to an existing file that is not one.
 *   TypeDoc copies such a file to `media/` and the link stops pointing at the repository.
 */
export function getLinksToNonDocuments(root, globs) {
  const files = getMarkdownListing(root).files
  const documents = new Set(files.filter((file) => getMatchesAny(file, globs)))
  /** @type {string[]} */
  const problems = []
  for (const document of [...documents].sort()) {
    const label = path.relative(root, document).split(path.sep).join("/")
    for (const target of new Set(getRelativeLinks(readFileSync(document, "utf8")))) {
      let decoded = target
      try {
        decoded = decodeURIComponent(target)
      } catch {
        // A target that is not valid percent-encoding is read as written.
      }
      const file = path.resolve(path.dirname(document), decoded)
      if (!existsSync(file) || !statSync(file).isFile() || documents.has(file)) continue
      problems.push(
        `${label}: links to ${path.relative(root, file).split(path.sep).join("/")}, which is not a project document, so TypeDoc copies it to media/ and the link leaves the site. Link the file by its https URL on the repository, or add it to "projectDocuments".`,
      )
    }
  }
  return problems
}
