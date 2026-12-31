// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// How `SecurityDeps` and `SecurityDevDeps` ask npm for advisories, and how they tell a report that found nothing from
// an audit that looked at nothing. npm prints JSON in both cases, so parsing it proves nothing on its own.

/**
 * What every audit here passes. npm's `offline` setting, in an `.npmrc` or as `npm_config_offline`, makes `npm audit`
 * print an empty report and exit 0 without asking the registry, so it is turned off for the audit.
 */
const ASK_THE_REGISTRY = ["--offline=false", "--json"]

/** `npm audit` for what users install. */
export const RUNTIME_AUDIT = ["audit", "--omit=dev", ...ASK_THE_REGISTRY]

/** `npm audit` for the whole tree. `NODE_ENV=production` or an `omit` setting would leave development packages out. */
export const WHOLE_TREE_AUDIT = ["audit", "--include=dev", ...ASK_THE_REGISTRY]

/** What to do when an audit gave no report. */
const NEXT_STEP =
  "Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again."

/**
 * @param {unknown} value - part of a parsed report.
 * @returns {value is object} whether it is an object with fields: not null and not a list.
 */
const getIsRecord = (value) => Object(value) === value && !Array.isArray(value)

/**
 * @param {unknown} report - what `npm audit --json` printed, parsed.
 * @param {readonly string[]} args - the arguments npm ran with, for the message.
 * @returns {string | undefined} why it is no report of an audit that ran, or undefined when it is one. An audit that
 *   could not reach the registry prints `{ message, error }`; one with no lockfile prints `{ error }`.
 */
export function getAuditProblem(report, args) {
  const command = `\`npm ${args.join(" ")}\``
  // Object() gives null, a number or text no fields, so each fails as a report that says nothing.
  const { auditReportVersion, vulnerabilities, message, error } = Object(report)
  if (error !== undefined || message !== undefined) {
    const said = [message, error?.code, error?.summary].filter((part) => part)
    const why = said.join(" ").replace(/\.$/u, "") || "npm gave no reason"
    return `${command} could not check the dependencies: ${why}. ${NEXT_STEP}`
  }
  const isReport = auditReportVersion === 2 && getIsRecord(vulnerabilities)
  if (isReport && Object.values(vulnerabilities).every(getIsRecord)) return undefined
  return `${command} printed JSON that is not a version 2 audit report, the form npm 7 and later print. ${NEXT_STEP}`
}
