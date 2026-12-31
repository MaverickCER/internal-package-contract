// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A public package publishes its OpenSSF Scorecard result so anyone can see it live (the README badge reads
// it); `ScorecardWorkflow` enforces that. Publishing has requirements of its own, each a failure when absent:
//
//   - a workflow under `.github/workflows` that uses `ossf/scorecard-action`, pinned to a full commit SHA;
//   - `publish_results: true`;
//   - the `id-token: write` permission that signs the result;
//   - a `schedule:` trigger, so the score does not go stale between pushes.
//
// The workflow text is read line by line, comments stripped; nothing is run. A private package is exempt
// (scripts/check-scorecard-workflow.mjs).

const ACTION = "ossf/scorecard-action@"

/** A workflow line without its indentation, a leading list dash, or a trailing comment. */
function clean(line) {
  const hash = line.indexOf(" #")
  const code = (hash === -1 ? line : line.slice(0, hash)).trim()
  return code.startsWith("- ") ? code.slice(2) : code
}

/**
 * @param {string} workflow - the text of a workflow file.
 * @returns {string[]} its meaningful lines, cleaned.
 */
function getMeaningful(workflow) {
  return workflow.split("\n").map(clean)
}

/**
 * @param {string} workflow - the text of a workflow file.
 * @returns {boolean} whether it runs the scorecard action.
 */
function getRunsScorecard(workflow) {
  return getMeaningful(workflow).some((line) => line.startsWith(`uses: ${ACTION}`))
}

/**
 * @param {string} workflow - the text of a workflow file that runs `ossf/scorecard-action`.
 * @returns {string[]} one sentence per problem; empty when the workflow publishes correctly.
 */
export function validateScorecardWorkflow(workflow) {
  const lines = getMeaningful(workflow)
  const problems = []
  const use = lines.find((line) => line.startsWith(`uses: ${ACTION}`))
  if (!/^[0-9a-f]{40}$/.test(use?.slice(`uses: ${ACTION}`.length))) {
    problems.push("the scorecard action must be pinned to a full commit SHA. Pin it.")
  }
  if (!lines.includes("publish_results: true")) {
    problems.push(
      "the scorecard action must set `publish_results: true` so the result is public. Set it.",
    )
  }
  if (!lines.includes("id-token: write")) {
    problems.push(
      "the scorecard job needs the `id-token: write` permission to sign its result. Add the permission.",
    )
  }
  if (!lines.includes("schedule:")) {
    problems.push(
      "the workflow needs a `schedule:` trigger so the score does not go stale. Add the trigger.",
    )
  }
  return problems
}

/**
 * @param {{ name: string, text: string }[]} workflows - every workflow file in the package.
 * @returns {string[]} problems prefixed with the file they are in; one problem when no workflow runs the action.
 */
export function validateScorecardWorkflows(workflows) {
  const scorecard = workflows.filter(({ text }) => getRunsScorecard(text))
  if (scorecard.length === 0) {
    return [
      "no workflow in .github/workflows runs `ossf/scorecard-action`, so the package publishes no Scorecard result.",
    ]
  }
  return scorecard.flatMap(({ name, text }) =>
    validateScorecardWorkflow(text).map((problem) => `${name}: ${problem}`),
  )
}
