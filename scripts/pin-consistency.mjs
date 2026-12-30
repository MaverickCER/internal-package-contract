// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Reads, offline, whether every pin of this package in a consumer names the same revision. The
// `PinConsistency` check fails on each disagreement found.
//
// A consumer pins this package in three places that must agree:
//   - the `devDependency` ref in package.json;
//   - the commit package-lock.json resolved it to;
//   - the commit SHA, with a `# vX` comment, of every reusable workflow it calls.
// Installed from the npm registry instead, the lockfile records a version, not a commit. Then every workflow pin
// must be the same commit, with the comment `v<installed version>`. Whether that commit is the one the tag names
// is a network question, scripts/pin-audit.mjs's.
// They drift apart when one is bumped by hand. The symptom is a repository that runs one
// revision's checks and another revision's release. This module only compares; it never rewrites
// (`upgrade` and the consumer's pin-sync workflow do that). A repository that neither depends on this
// package nor calls its workflows, this one included, does not apply.
//
// It cannot tell whether a commit is reachable from this repository's default branch; that needs the
// network and is scripts/pin-audit.mjs's question.

import { readFileSync } from "node:fs"
import { getRegistryVersion, getShaFromLockfile } from "./init-lib.mjs"
import { PACKAGE_NAME, getStandardDependency } from "./package-name.mjs"

const FULL_SHA = /^[0-9a-f]{40}$/
const PIN =
  /uses:\s*[\w.-]+\/internal-package-contract\/\.github\/workflows\/[\w.-]+\.ya?ml@([^\s#]+)(?:[ \t]*#[ \t]*([^\n]*))?/g

/**
 * @param {string} packageJson - the consumer's `package.json` text.
 * @returns {string | undefined} the ref after `#` in the git dependency on this package, if there is one.
 */
export function getDevDependencyRef(packageJson) {
  try {
    // A missing `devDependencies`, a missing entry and a spec that is not `github:...#ref` all throw
    // here. A throw is the same answer as no ref, below.
    const { spec } = getStandardDependency(JSON.parse(packageJson))
    return /^github:[^#]+#(.+)/.exec(spec)[1]
  } catch {
    // Not JSON, or not a git dependency on this package: no ref to read.
  }
  return undefined
}

/**
 * @param {string} packageJson - the consumer's `package.json` text.
 * @returns {boolean} whether the devDependency on this package is a version range from the npm registry.
 */
export function getIsRegistryDependency(packageJson) {
  try {
    const { spec } = getStandardDependency(JSON.parse(packageJson))
    // Stryker disable next-line Regex: any range npm resolves from the registry starts with one of these
    return /^(?:[\^~<>=]|\d|npm:(?:@maverickcer\/)?internal-package-contract@)/u.test(spec)
  } catch {
    // Not JSON, or no dependency on this package.
    return false
  }
}

/**
 * Checks an install from the npm registry: one commit across the workflow pins, each named for the installed release.
 * @param {string | undefined} lockfile
 * @param {readonly { file: string, line: number, ref: string, comment: string }[]} pins
 * @returns {string[]} the problems.
 */
function getRegistryPinProblems(lockfile, pins) {
  const version = getRegistryVersion(lockfile)
  if (version === undefined) {
    return [
      `package-lock.json: no version of ${PACKAGE_NAME} installed from the npm registry is recorded; run \`npm install\` so the lockfile records one.`,
    ]
  }
  const release = `v${version}`
  const commits = [...new Set(pins.filter((pin) => FULL_SHA.test(pin.ref)).map((pin) => pin.ref))]
  const problems = []
  for (const pin of pins) {
    const where = `${pin.file}:${String(pin.line)}`
    if (!FULL_SHA.test(pin.ref)) {
      problems.push(
        `${where}: workflow is pinned to "${pin.ref}"; pin a full 40-character commit SHA, never a branch or tag. Run \`internal-package-contract upgrade ${release}\` to pin it.`,
      )
    } else if (pin.comment !== release) {
      problems.push(
        `${where}: comment says ${pin.comment === "" ? "nothing" : pin.comment} but package-lock.json installed ${release}. Run \`internal-package-contract upgrade ${release}\` to pin ${release}.`,
      )
    }
  }
  if (commits.length > 1) {
    problems.push(
      `The workflows pin ${String(commits.length)} different commits (${commits.map((sha) => sha.slice(0, 7)).join(", ")}) for one installed release; run \`internal-package-contract upgrade ${release}\` to pin them all to it.`,
    )
  }
  return problems
}

/**
 * @param {string} packageJson - the consumer's `package.json` text.
 * @returns {string | undefined} the problem when the dependency is under the name releases before 0.22.0 used.
 */
function getLegacyNameProblem(packageJson) {
  try {
    const { legacy } = getStandardDependency(JSON.parse(packageJson))
    if (!legacy) return undefined
    // The release running this check is the one that renames, so the command names it.
    const tag = `v${String(JSON.parse(readFileSync(new URL("../package.json", import.meta.url)).toString()).version)}`
    return `package.json: the dependency is named "internal-package-contract"; from 0.22.0 it is installed as ${PACKAGE_NAME}, and the workflows run files from that path. Run \`internal-package-contract upgrade ${tag}\`: it renames the dependency and its import specifiers, and keeps the "internal-package-contract" settings key.`
  } catch {
    // Not JSON, or no dependency on this package: nothing to rename.
  }
  return undefined
}

/**
 * @param {string} text - a workflow file.
 * @returns {{ line: number, ref: string, comment: string }[]} each call of one of this package's
 *   reusable workflows: the 1-based line, what follows `@`, and the trailing `# ...` comment.
 */
export function getWorkflowPins(text) {
  return [...text.matchAll(PIN)].map((match) => ({
    line: text.slice(0, match.index).split("\n").length,
    ref: match[1],
    comment: (match[2] ?? "").trim(),
  }))
}

/**
 * @param {{ packageJson: string, lockfile: string | undefined, workflows: readonly { file: string, text: string }[] }} input
 * @returns {{ applies: boolean, problems: string[] }} `applies` is false for a repository that neither
 *   depends on this package nor calls its workflows (including this repository itself).
 */
export function checkPins({ packageJson, lockfile, workflows }) {
  const ref = getDevDependencyRef(packageJson)
  const pins = workflows.flatMap(({ file, text }) =>
    getWorkflowPins(text).map((pin) => ({ ...pin, file })),
  )
  const fromRegistry = getIsRegistryDependency(packageJson)
  if (ref === undefined && !fromRegistry && pins.length === 0)
    return { applies: false, problems: [] }
  const legacy = getLegacyNameProblem(packageJson)
  if (legacy !== undefined) return { applies: true, problems: [legacy] }
  if (fromRegistry) return { applies: true, problems: getRegistryPinProblems(lockfile, pins) }
  if (ref === undefined) {
    return {
      applies: true,
      problems: [
        `package.json: workflows call internal-package-contract but it is not a devDependency (from npm or GitHub), so the installed checks and the workflows cannot be the same revision. Add it with \`npm install --save-dev ${PACKAGE_NAME}\`.`,
      ],
    }
  }

  const locked = getShaFromLockfile(lockfile)
  if (locked === undefined) {
    return {
      applies: true,
      problems: [
        `package-lock.json: no commit is recorded for ${PACKAGE_NAME}; run \`npm install\` so the lockfile pins one.`,
      ],
    }
  }

  const problems = []
  if (FULL_SHA.test(ref) && ref !== locked) {
    problems.push(
      `package.json: devDependency is pinned to ${ref.slice(0, 7)} but package-lock.json resolved ${locked.slice(0, 7)}. Run \`npm install\` so the lockfile and the devDependency agree.`,
    )
  }
  for (const pin of pins) {
    const where = `${pin.file}:${pin.line}`
    if (!FULL_SHA.test(pin.ref)) {
      problems.push(
        `${where}: workflow is pinned to "${pin.ref}"; pin a full 40-character commit SHA, never a branch or tag.`,
      )
    } else if (pin.ref !== locked) {
      problems.push(
        `${where}: workflow is pinned to ${pin.ref.slice(0, 7)} but package-lock.json resolved ${locked.slice(0, 7)}. Run \`internal-package-contract sync --apply --update\` to re-pin the workflow.`,
      )
    } else if (pin.comment === "") {
      problems.push(
        `${where}: add a trailing "# <release>" comment naming the release this commit is. Add the comment.`,
      )
    } else if (/^v\d/.test(ref) && pin.comment !== ref) {
      problems.push(
        `${where}: comment says ${pin.comment} but the devDependency is ${ref}. Fix the comment to match.`,
      )
    }
  }
  return { applies: true, problems }
}
