// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// CITATION.cff (Citation File Format 1.2.0), written from package.json so a citation never disagrees with the
// package: name -> title, version, repository -> repository-code, license -> license (an SPDX id), author ->
// authors. `date-released` is left out; nothing in package.json says when a version was released.
//
// `generate` keeps the file current when the package has one. Delete the file to turn this off; run `init`, or
// create an empty CITATION.cff and run `internal-package-contract generate`, to turn it on.

/** The file name, at the package root. */
export const CITATION_FILE = "CITATION.cff"

/** @param {string} text @returns {string} the text as a YAML double-quoted scalar. */
const quote = (text) => JSON.stringify(text)

/**
 * @param {unknown} repository - package.json `repository`, a string or `{ url }`.
 * @returns {string | undefined} an https URL, without the `git+` prefix or `.git` suffix.
 */
export function getRepositoryUrl(repository) {
  const raw = typeof repository === "string" ? repository : repository?.url
  if (typeof raw !== "string") return undefined
  const url = raw.replace(/^git\+/u, "").replace(/\.git$/u, "")
  if (/^[\w-]+\/[\w.-]+$/u.test(url)) return `https://github.com/${url}`
  const ssh = /^git@([^:]+):(.+)$/u.exec(url)
  if (ssh !== null) return `https://${ssh[1]}/${ssh[2]}`
  return /^https?:\/\//u.test(url) ? url : undefined
}

/**
 * @param {unknown} author - package.json `author`: `{ name, url?, email? }` or "Name <email> (url)".
 * @returns {{ name: string, email?: string, website?: string } | undefined}
 */
function getAuthorEntity(author) {
  if (typeof author === "string") {
    // The name runs to the first `<` or `(`; the rest is read on its own, so no pattern has to split the spaces
    // between the parts (linear time).
    const text = author.trim()
    const before = String(text.split(/[<(]/u)[0])
    const name = before.trim()
    const match = /^(?:<([^>]*)>)?\s*(?:\(([^)]*)\))?$/u.exec(text.slice(before.length))
    if (match === null || name === "") return undefined
    return { name, email: match[1] || undefined, website: match[2] || undefined }
  }
  if (
    author !== null &&
    typeof author === "object" &&
    typeof (/** @type {any} */ (author).name) === "string"
  ) {
    const { name, email, url } = /** @type {any} */ (author)
    return { name, email: email || undefined, website: url || undefined }
  }
  return undefined
}

/**
 * @param {any} pkg - the parsed `package.json`.
 * @returns {{ problems: string[], text: string }} the file's text, or what stops it being written.
 */
export function getCitationFile(pkg) {
  const problems = []
  if (typeof pkg?.name !== "string" || pkg.name === "")
    problems.push('package.json has no "name" for CITATION.cff. Add it.')
  if (typeof pkg?.version !== "string" || pkg.version === "")
    problems.push('package.json has no "version" for CITATION.cff. Add it.')
  const url = getRepositoryUrl(pkg?.repository)
  if (url === undefined)
    problems.push(
      'package.json has no "repository" URL for CITATION.cff. Add it as an https or git+https URL.',
    )
  const license = pkg?.license
  if (
    typeof license !== "string" ||
    license === "" ||
    /^(?:SEE LICENSE|UNLICENSED)/u.test(license)
  ) {
    problems.push(
      'package.json "license" must be an SPDX identifier such as "MIT" for CITATION.cff. Set it.',
    )
  }
  const author = getAuthorEntity(pkg?.author)
  if (author === undefined)
    problems.push(
      'package.json has no "author" with a name for CITATION.cff. Add { "name": "..." }.',
    )
  if (problems.length > 0) return { problems, text: "" }

  const lines = [
    "cff-version: 1.2.0",
    `message: ${quote("If you use this software, please cite it using the metadata from this file.")}`,
    `title: ${quote(pkg.name)}`,
    `version: ${quote(pkg.version)}`,
    "authors:",
    `  - name: ${quote(author.name)}`,
  ]
  if (author.email !== undefined) lines.push(`    email: ${quote(author.email)}`)
  if (author.website !== undefined) lines.push(`    website: ${quote(author.website)}`)
  lines.push(`repository-code: ${quote(url)}`)
  const ids = license.split(/\s+OR\s+/u)
  if (ids.length === 1) lines.push(`license: ${quote(license)}`)
  else lines.push("license:", ...ids.map((id) => `  - ${quote(id)}`))
  return { problems: [], text: `${lines.join("\n")}\n` }
}
