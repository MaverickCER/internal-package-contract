// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A package that declares a minimum Node.js in `engines` promises it works there. That promise is only as good
// as the CI that runs on that exact version, so `EngineMatrix` fails when no workflow tests the declared minimum.
// This reads the exact lowest version `engines.node` allows with semver (`>=22.12.0` is 22.12.0, not 22). A line
// such as `22.x` does not count: setup-node resolves it to the newest 22. A workflow tests the minimum when a
// `node-version:` value is exactly that version, or when it has the template's node-floor job, which reads the
// minimum from engines.node itself and sets up that version. It reads declarations, never runs anything. A
// missing `engines.node`, or one with no lower bound semver can read, is its own failure state. A private package
// is exempt (scripts/check-engines.mjs).

import semver from "semver"

/**
 * @param {unknown} range - the `engines.node` value, such as `>=22.12.0`, `^22.4`, `22.x` or `>=22 <25`.
 * @returns {string | undefined} the exact lowest version the range allows, such as `22.12.0`, or undefined when
 *   semver cannot read the range or it has no lower bound (`*`, `<24`), so the check fails closed.
 */
export function getMinimumNodeVersion(range) {
  // null for text that is no range and for anything that is not text; a blank range is `*`, which has no lower bound.
  const valid = semver.validRange(range)
  if (valid === null) return undefined
  const minimum = semver.minVersion(valid)
  return minimum === null || minimum.version === "0.0.0" ? undefined : minimum.version
}

/**
 * The template's node-floor job: a step runs the `node-floor` command, and setup-node takes the version it
 * writes (`node-version: ${{ steps.<id>.outputs.version }}`). That job tests whatever minimum engines.node holds.
 * @param {string} text - a workflow file.
 * @returns {boolean} true when the file has both parts.
 */
export function getHasNodeFloorJob(text) {
  return (
    /\bnode-floor\s+--output\b/u.test(text) &&
    /^\s*node-version\s*:\s*\$\{\{\s*steps\.[\w-]+\.outputs\.version\s*\}\}\s*$/mu.test(text)
  )
}

/**
 * The Node versions a workflow file asks for. That is every value on a `node-version:` line (one
 * value or an inline matrix list), and every item of a block list after one.
 * @param {string} text - a workflow file.
 * @returns {string[]} the raw version strings.
 */
export function getTestedVersions(text) {
  const versions = []
  const lines = text.split("\n")
  lines.forEach((line, index) => {
    const match = /^\s*node-version\s*:\s*([^#]*)/.exec(line)
    if (match === null) return
    const inline = match[1]
    if (inline !== "") {
      versions.push(...inline.replace(/[[\]"']/g, "").split(","))
      return
    }
    for (const next of lines.slice(index + 1)) {
      // An empty item (`- `) is still an item of the list: it adds nothing, and the list goes on.
      const item = /^\s*-(?:\s*(\S(?:.*\S)?))?/.exec(next)
      if (item === null) break
      versions.push((item[1] ?? "").replace(/["']/g, ""))
    }
  })
  return versions.map((version) => version.trim()).filter((version) => version !== "")
}

/**
 * @param {{ engines?: { node?: unknown } }} manifest - the package's `package.json`.
 * @param {readonly string[]} workflows - the text of every workflow file.
 * @returns {{ state: "ok" | "no-engines" | "unreadable" | "untested", minimum?: string, tested?: string[],
 *   nodeFloorJob?: boolean }} the exact versions the workflows pin, and whether one has the node-floor job.
 */
export function judgeEngineMatrix(manifest, workflows) {
  const declared = manifest.engines?.node
  if (declared === undefined) return { state: "no-engines" }
  const minimum = getMinimumNodeVersion(declared)
  if (minimum === undefined) return { state: "unreadable" }
  const tested = [
    ...new Set(
      workflows
        .flatMap(getTestedVersions)
        .map((version) => semver.valid(version))
        .filter((version) => version !== null),
    ),
  ].sort(semver.compare)
  const nodeFloorJob = workflows.some(getHasNodeFloorJob)
  return {
    state: nodeFloorJob || tested.includes(minimum) ? "ok" : "untested",
    minimum,
    tested,
    nodeFloorJob,
  }
}
