// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Files a package keeps for its maintainers and never publishes: a TODO list and an outreach backlog. The Packaging
// check (scripts/run-publint.mjs) fails a tarball that holds one at any depth, because npm publishes whatever the
// `files` field and `.npmignore` let through, and a note written for the team then reaches every consumer.

import path from "node:path"

/** The note files a tarball must not hold, matched by file name at any depth and in any case. */
export const PRIVATE_NOTES = Object.freeze(["TODO.md", "BACKLOG.md"])

const LOWER = new Set(PRIVATE_NOTES.map((name) => name.toLowerCase()))

/**
 * @param {readonly string[]} names - the paths inside the tarball, without the leading `package/`.
 * @returns {string[]} the ones that are private notes, in the order given.
 */
export function getPrivateNotesIn(names) {
  return names.filter((name) => LOWER.has(path.posix.basename(name).toLowerCase()))
}

/**
 * @param {readonly string[]} found - the private notes `getPrivateNotesIn` returned.
 * @returns {string} the problem, with what to do next. The names are sorted, so the message is the same on every run.
 */
export function getPrivateNotesProblem(found) {
  return `Packaging: the tarball would publish private notes: ${[...found].sort().join(", ")}. List only what ships in package.json "files", or add them to .npmignore, then run the contract again.`
}
