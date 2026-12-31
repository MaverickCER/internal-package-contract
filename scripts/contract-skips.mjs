// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The checks a run leaves out, and why. A check that does not run says so, with what runs it: a run that
// looks green because it quietly looked at less is the failure this prevents.

/** @param {string | undefined} value */
function getIds(value) {
  return (value ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
}

/**
 * @param {readonly string[]} argv
 * @param {string} name - the flag, without dashes.
 * @returns {string | undefined} its value in `--name value` or `--name=value` form.
 */
function getFlagValue(argv, name) {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`))
  if (inline !== undefined) return inline.slice(inline.indexOf("=") + 1)
  const index = argv.indexOf(`--${name}`)
  return index === -1 ? undefined : argv[index + 1]
}

/**
 * @typedef {object} Omitted
 * @property {string} id - the check that did not run.
 * @property {string} why - what left it out.
 * @property {string} enable - what runs it.
 */

/**
 * @param {object} input
 * @param {readonly string[]} input.argv
 * @param {readonly string[]} input.available - every check the contract declares.
 * @param {readonly string[] | undefined} input.selected - the checks this run covers; undefined for all of them.
 * @param {string | undefined} [input.changedReason] - what `--changed` found, when it left checks out.
 * @returns {Omitted[]} each check the run leaves out, in contract order.
 */
export function getOmittedChecks({ argv, available, selected, changedReason }) {
  if (selected === undefined) return []
  const skipped = new Set(getIds(getFlagValue(argv, "skip")))
  const named = new Set([
    ...getIds(getFlagValue(argv, "checks")),
    ...getIds(getFlagValue(argv, "only")),
  ])
  return available
    .filter((id) => !selected.includes(id))
    .map((id) => {
      if (skipped.has(id)) {
        return { id, why: "it is named in --skip", enable: `Remove ${id} from --skip.` }
      }
      if (named.size > 0 && !named.has(id)) {
        return { id, why: "--checks does not name it", enable: `Add ${id} to --checks.` }
      }
      return {
        id,
        why: `--changed: ${changedReason ?? "the changed files cannot affect it"}, so it cannot be affected`,
        enable: "Run without --changed, or change a file this check reads.",
      }
    })
}

/**
 * @param {readonly Omitted[]} omitted
 * @returns {string} the lines to print, or an empty string when nothing was left out.
 */
export function renderOmitted(omitted) {
  if (omitted.length === 0) return ""
  return [
    `Not run (${String(omitted.length)}):`,
    ...omitted.map((item) => `  SKIPPED ${item.id}: ${item.why}. ${item.enable}`),
    "",
  ].join("\n")
}
