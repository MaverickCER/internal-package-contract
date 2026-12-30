// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The output contract of the benchmark kit: the exact shape of the `results.json` it writes. Anything that
// reads results (the history, the pull-request summary, the history page, the contract checks) relies on this
// shape. `validateResults` returns every departure from it, and run-suite.mjs refuses to write results that
// have one.
//
// results.json (schemaVersion 4)
// {
//   metadata: {
//     schemaVersion: 4,
//     package: { name, version?, bundleFiles? },
//     workload: { unit, description, typicalN },
//     tiers: number[],                        // the ladder this run measured
//     environment: { cpuModel, logicalCores, physicalCores, totalMemoryMb, platform, processArch, nodeVersion, runner, isCI },
//     git: { gitCommit, gitBranch, gitDirty },
//     bundleSizes: { [file]: { bytes, gzipBytes } },
//     costRates: { vCpuHourUsd, gbSecondUsd, minMemoryMb },
//     timing: { startedAtUtc, finishedAtUtc, totalSuiteDurationMs },
//     generatedBy, versions
//   },
//   results: {                                // one entry per measured group
//     "<group>": {                            // "end-to-end:baseline" | "end-to-end:with-package" | "end-to-end:overhead" | "fn:<id>" | "fn:<id>@<variant>" | "fn:<id>#<variable>" | "fn:<id>@<variant>#<variable>"
//       area: "end-to-end" | "function", derived?: true,
//       // A group varies ONE variable: the suite's unit, or (after "#") another variable the function sweeps,
//       // with the others held at their base values (`held`). Its growth class is that variable's alone.
//       tiers: { "n<size>": { id, status: "completed"|"failed", inputs: { <variable>: size }, held?: { <other variable>: value },
//                              durationMs: { minMs, medianMs, p95Ms, maxMs, stdDevMs, iterations, warmupIterations },
//                              cpuMs: <same stats>, heapDeltaBytes, opsPerSecond, configuration,
//                              paired?: { pairs, medianMs, meanMs, stdDevMs, ci95Ms } }   // on the with-package tiers: the interleaved per-pair difference (the overhead) and its 95% interval
//                         | { id, status: "failed", inputs, error: { name, message } } }
//     }
//   },
//   analysis: {
//     complexity: { "<group>": { class, exponent, rSquared, reason?, variable, discarded?, size?, unmeasured?, minRSquared?, notation, points, expected?, expectedNotation?, agreement? } },
//     endToEnd:   [ { n, baselineMs, withPackageMs, overheadMs, overheadPercent, overheadCi95Ms, overheadCi95Percent, pairs, overheadCpuMs, overheadHeapBytes, cost } ],
//     contribution: [ { id, group, description, rows: [ { n, calls, estimatedMs, exclusiveMs, shareOfTotal } ] } ],
//     cost: { typicalN, typical, largest },
//     coverage: { benchmarks: [ { id, covers: { "<function>": { "<parameter or key>": "<accounting>" } } } ], notBenchmarked: { "<function>": "<why>" } }
//   }
// }

import { RESULTS_SCHEMA_VERSION } from "./run.mjs"

/**
 * Reads `key` off `value`, tolerating a missing value. A results file under validation may be
 * anything. The validator reports every departure from the contract instead of crashing.
 * @param {any} value - what to read from.
 * @param {string} key - the property to read.
 * @returns {any} the property, or `undefined`.
 */
const get = (value, key) => value?.[key]

const getIsObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value)
const STAT_KEYS = [
  "minMs",
  "medianMs",
  "p95Ms",
  "maxMs",
  "stdDevMs",
  "iterations",
  "warmupIterations",
]

function checkStats(stats, at, problems) {
  if (!getIsObject(stats)) {
    problems.push(`${at} must be a duration-statistics object. Write the statistics object.`)
    return
  }
  for (const key of STAT_KEYS) {
    // `Number.isFinite` is false for anything that is not a finite number, strings included.
    if (!Number.isFinite(stats[key])) {
      problems.push(`${at}.${key} must be a finite number. Write the number.`)
    }
  }
}

/**
 * Checks a parsed `results.json` against the shape the kit writes.
 *
 * @remarks
 * Everything that reads results (the history, the pull-request summary, the history page and the contract
 * checks) relies on this shape, so it returns every departure from it instead of stopping at the first. The
 * input may be any value; a non-object gives one problem. It checks `metadata` (the schema version must
 * equal {@link RESULTS_SCHEMA_VERSION}), each group's `area` and tiers, each completed tier's duration
 * statistics, each failed tier's error message, and the presence of the `analysis` sections. Pure; never
 * throws.
 *
 * @param {unknown} results - a parsed results.json.
 * @returns {string[]} every way it departs from the documented shape; empty when valid.
 * @example
 * ```ts
 * import { validateResults } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(validateResults("not results")) // ["results must be an object. Add the object."]
 * ```
 *
 * @see {@link runSuite}
 * @see {@link RESULTS_SCHEMA_VERSION}
 */
export function validateResults(results) {
  const problems = []
  if (!getIsObject(results)) return ["results must be an object. Add the object."]

  const { metadata, results: groups, analysis } = results
  if (!getIsObject(metadata)) problems.push("metadata must be an object. Add the object.")
  else {
    if (metadata["schemaVersion"] !== RESULTS_SCHEMA_VERSION) {
      problems.push(
        `metadata.schemaVersion must be ${String(RESULTS_SCHEMA_VERSION)}. Set it to that version.`,
      )
    }
    if (typeof get(metadata["package"], "name") !== "string")
      problems.push("metadata.package.name must be a string. Set it to a string.")
    if (typeof get(metadata["workload"], "unit") !== "string")
      problems.push("metadata.workload.unit must be a string. Set it to a string.")
    if (!Array.isArray(metadata["tiers"]) || metadata["tiers"].length === 0)
      problems.push("metadata.tiers must list the measured sizes. Add the sizes.")
    for (const key of ["environment", "git", "bundleSizes", "costRates", "timing"]) {
      if (!getIsObject(metadata[key]))
        problems.push(`metadata.${key} must be an object. Add the object.`)
    }
  }

  if (!getIsObject(groups))
    problems.push("results must map each group to its tiers. Add the groups map.")
  else {
    for (const [group, value] of Object.entries(groups)) {
      if (!["end-to-end", "function"].includes(get(value, "area")))
        problems.push(
          `results["${group}"].area must be "end-to-end" or "function". Set the area to one of them.`,
        )
      if (!getIsObject(get(value, "tiers"))) {
        problems.push(`results["${group}"].tiers must be an object. Add the object.`)
        continue
      }
      for (const [tier, entry] of Object.entries(value.tiers)) {
        const at = `results["${group}"].tiers.${tier}`
        if (!/^n\d+$/.test(tier))
          problems.push(`${at}: tier names look like "n640". Rename the tier.`)
        if (typeof get(entry, "id") !== "string")
          problems.push(`${at}.id must be a string. Set it to a string.`)
        if (!getIsObject(get(entry, "inputs")))
          problems.push(`${at}.inputs must be an object. Add the object.`)
        const status = get(entry, "status")
        if (status === "completed") {
          if (entry.derived) {
            // A derived entry (the overhead) carries only the figure computed from other groups.
            if (typeof get(entry.durationMs, "medianMs") !== "number") {
              problems.push(`${at}.durationMs.medianMs must be a number. Write the number.`)
            }
          } else {
            checkStats(entry.durationMs, `${at}.durationMs`, problems)
            checkStats(entry.cpuMs, `${at}.cpuMs`, problems)
            if (typeof entry.heapDeltaBytes !== "number")
              problems.push(`${at}.heapDeltaBytes must be a number. Write the number.`)
          }
        } else if (status === "failed") {
          if (typeof get(entry.error, "message") !== "string")
            problems.push(`${at}.error.message must be a string. Set it to a string.`)
        } else {
          problems.push(
            `${at}.status must be "completed" or "failed". Set the status to one of them.`,
          )
        }
      }
    }
  }

  if (!getIsObject(analysis)) problems.push("analysis must be an object. Add the object.")
  else {
    if (!getIsObject(analysis["complexity"]))
      problems.push("analysis.complexity must be an object. Add the object.")
    if (!Array.isArray(analysis["endToEnd"]))
      problems.push("analysis.endToEnd must be an array. Add the array.")
    if (!Array.isArray(analysis["contribution"]))
      problems.push("analysis.contribution must be an array. Add the array.")
    if (!getIsObject(analysis["cost"]))
      problems.push("analysis.cost must be an object. Add the object.")
  }
  return problems
}
