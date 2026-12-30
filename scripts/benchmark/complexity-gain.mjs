// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Which benchmark groups got worse at big-O than the last release, and whether a human accepted each one.
//
// A gain is a group whose fitted class is worse than the baseline's and whose exponent moved by at least
// `SHIFT_MARGIN` (classify-complexity.mjs). An improvement is never a finding. A label that flips at a class
// boundary without the exponent moving is not one either. A derived group (the overhead) is skipped.
//
// A gain is accepted by a complete, unexpired record in `.repo-contract/exceptions/benchmark-complexity.json`
// with the id `benchmark-complexity:<suite>:<group>:<class>`. A record accepts growth to its `to` class or any
// cheaper one; growing past it needs a new record. The first complete matching record wins. An incomplete
// match is reported by id with its missing fields (exception-fields.mjs).
//
// The `BenchmarkComplexity` check and the pull-request benchmark gate (gates.mjs) both judge with this
// module. So what a pull request may do is what a release may ship.

import { COMPLEXITY_CLASSES, detectComplexityShift } from "./classify-complexity.mjs"
import { getResultsToMeasurements } from "./lib/results.mjs"
import { getMissingFields, REQUIRED_FIELDS } from "../exception-fields.mjs"
import { getIsDerivedGroup } from "./page-sections.mjs"

export { getMissingFields, REQUIRED_FIELDS }

/** Where a repository records the complexity increases it accepts. */
export const REGISTRY_RELATIVE_PATH = ".repo-contract/exceptions/benchmark-complexity.json"

/**
 * @param {string | null | undefined} complexityClass
 * @returns {number} its position from cheapest (0) to worst, or -1 for anything unknown.
 */
export function getClassRank(complexityClass) {
  return COMPLEXITY_CLASSES.indexOf(complexityClass)
}

/**
 * @typedef {object} Gain
 * @property {string} suite - the benchmark suite's directory name.
 * @property {string} group - the benchmark group.
 * @property {string} previousClass
 * @property {string} currentClass
 * @property {number} previousExponent
 * @property {number} currentExponent
 */

/**
 * @param {string} suite - the suite's directory name.
 * @param {object | null | undefined} baseline - the baseline run's results.json (the last release's).
 * @param {object | null | undefined} current - this run's results.json.
 * @returns {Gain[]} every measured group whose class got worse than the baseline's.
 */
export function getComplexityGains(suite, baseline, current) {
  const before = getResultsToMeasurements(baseline)
  const gains = []
  for (const [group, tiers] of Object.entries(getResultsToMeasurements(current))) {
    if (getIsDerivedGroup(group)) continue
    const shift = detectComplexityShift(before[group], tiers)
    // Stryker disable next-line EqualityOperator: equivalent -- a shift always changes the class, so the two ranks are never equal and `<=` and `<` agree.
    if (!shift.shifted || getClassRank(shift.currentClass) <= getClassRank(shift.previousClass))
      continue
    gains.push({
      suite,
      group,
      previousClass: shift.previousClass,
      currentClass: shift.currentClass,
      previousExponent: shift.previousExponent,
      currentExponent: shift.currentExponent,
    })
  }
  return gains
}

/**
 * @param {string} suite
 * @param {string} group
 * @param {string} toClass - the class the record accepts.
 * @returns {string} the record id that accepts a group growing to `toClass`.
 */
export function gainExceptionId(suite, group, toClass) {
  return `benchmark-complexity:${suite}:${group}:${toClass}`
}

/**
 * @param {Gain} gain
 * @returns {string} one line saying what got worse.
 */
export function describeGain(gain) {
  return `${gain.suite} / ${gain.group}: ${gain.previousClass} -> ${gain.currentClass} (exponent ${gain.previousExponent.toFixed(2)} -> ${gain.currentExponent.toFixed(2)})`
}

/**
 * Matches each gain with the record that accepts it. A record accepts a group growing to its `to`
 * class or to any cheaper one. Growing past it needs a new record: the human accepted that increase
 * and not a larger one.
 * @param {readonly Gain[]} gains
 * @param {readonly Record<string, unknown>[]} records - the registry's records.
 * @param {Date} now
 * @returns {{ accepted: { gain: Gain, id: string }[], unaccepted: { gain: Gain, id: string, reason: string }[] }}
 */
export function judgeGains(gains, records, now) {
  const accepted = []
  const unaccepted = []
  for (const gain of gains) {
    const id = gainExceptionId(gain.suite, gain.group, gain.currentClass)
    const matching = records.filter(
      (record) =>
        record.suite === gain.suite &&
        record.group === gain.group &&
        getClassRank(/** @type {string} */ (record.to)) >= getClassRank(gain.currentClass),
    )
    const complete = matching.find((record) => getMissingFields(record, now).length === 0)
    if (complete !== undefined) {
      accepted.push({ gain, id: String(complete.id) })
      continue
    }
    const first = matching[0]
    unaccepted.push({
      gain,
      id,
      reason:
        first === undefined
          ? "no record accepts it"
          : `${String(first.id)} is not complete (missing: ${getMissingFields(first, now).join(", ")})`,
    })
  }
  return { accepted, unaccepted }
}
