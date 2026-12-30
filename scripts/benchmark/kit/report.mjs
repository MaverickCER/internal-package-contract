// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Renders results.json as the human report (BENCHMARKS.md). It leads with costs on purpose: what adopting the
// package adds to one operation, to a bill and to a cold start. The benefits live elsewhere in the repository.
// Every number is one run's measurement on one machine. The report says so, warns against comparing it with
// another machine's, and links READING-BENCHMARKS.md where `docsPath` says it is. Dollar figures are labelled
// order-of-magnitude estimates.

import { getPublicMessage } from "../public-message.mjs"
import { explainUndetermined } from "../explain-undetermined.mjs"
import { describeGroup } from "../trend.mjs"
import { COMPLEXITY_NOTATION, getExpectation, formatGroupName } from "./define.mjs"
import { formatUsd } from "./cost-model.mjs"

/**
 * Formats a duration in milliseconds compactly.
 *
 * @remarks
 * Under one millisecond it shows microseconds, from one millisecond to a second it shows milliseconds, and
 * above that it shows seconds, each to three significant digits. Zero is `0`. A value that is not finite is
 * `n/a`.
 *
 * @param {number} ms - milliseconds.
 * @returns {string} a compact duration (µs below 1 ms, seconds above 1000 ms).
 * @example
 * ```ts
 * import { formatMs } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatMs(0.25)) // "250 µs"
 * console.log(formatMs(12.5)) // "12.5 ms"
 * console.log(formatMs(2500)) // "2.50 s"
 * ```
 *
 * @see {@link formatBytes}
 */
export function formatMs(ms) {
  if (!Number.isFinite(ms)) return "n/a"
  if (ms === 0) return "0"
  if (ms < 1) return `${(ms * 1000).toPrecision(3)} µs`
  if (ms < 1000) return `${ms.toPrecision(3)} ms`
  return `${(ms / 1000).toPrecision(3)} s`
}

/**
 * Formats a byte count compactly.
 *
 * @remarks
 * Under 1 KiB it shows bytes, under 1 MiB it shows KiB, and above that MiB (there is no larger unit). A
 * negative count, such as a heap change, keeps its sign. A value that is not finite is `n/a`.
 *
 * @param {number} bytes - a byte count (may be negative: a heap delta).
 * @returns {string} a compact size.
 * @example
 * ```ts
 * import { formatBytes } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatBytes(512)) // "512 B"
 * console.log(formatBytes(1536)) // "1.5 KiB"
 * console.log(formatBytes(-2 * 1024 * 1024)) // "-2.0 MiB"
 * ```
 *
 * @see {@link formatMs}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "n/a"
  const abs = Math.abs(bytes)
  const sign = bytes < 0 ? "-" : ""
  if (abs < 1024) return `${sign}${String(Math.round(abs))} B`
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KiB`
  return `${sign}${(abs / (1024 * 1024)).toFixed(1)} MiB`
}

const getPercent = (value) => {
  if (!Number.isFinite(value)) return "n/a" // also null: the baseline took no time
  // Against an empty baseline the relative overhead is huge by construction; show a multiple instead.
  if (value >= 1000) return `${Math.round(value / 100 + 1).toLocaleString("en-US")}× baseline`
  return `${value.toFixed(value < 10 ? 1 : 0)}%`
}
/** @param {number | null} value @returns {string} how large the overhead is, against the baseline. */
const getAgainstBaseline = (value) => {
  const text = getPercent(value)
  return text.endsWith("× baseline")
    ? `${text.slice(0, -" baseline".length)} the baseline`
    : `${text} of the baseline`
}
/** @param {string} name - a variable's name. @returns {string} a column heading for how many of it there are. */
const getPlural = (name) => (name.endsWith("s") ? name : `${name}s`)
/** A price range, smallest first (CPU time can exceed wall time, so "low" is not always lower). */
const getRange = (a, b) => {
  const low = Math.min(a, b)
  const high = Math.max(a, b)
  return formatUsd(low) === formatUsd(high)
    ? formatUsd(low)
    : `${formatUsd(low)} – ${formatUsd(high)}`
}
/**
 * A price shown only to the nearest power of ten, so no one quotes a precision the measurement does
 * not have.
 * @param {number} a - one end of the bracket, USD per million operations.
 * @param {number} b - the other end.
 * @returns {string} e.g. `~$0.1`, or `~$0.01 – $1` when the bracket spans orders of magnitude.
 */
export function orderOfMagnitudeUsd(a, b) {
  const low = Math.min(a, b)
  const high = Math.max(a, b)
  const getNearest = (value) => {
    if (!(value > 0)) return "$0"
    const exponent = Math.round(Math.log10(value))
    return `$${(10 ** exponent).toFixed(Math.max(0, -exponent))}`
  }
  const lo = getNearest(low)
  const hi = getNearest(high)
  return lo === hi ? `~${lo}` : `~${lo} – ${hi}`
}
const getRow = (cells) => `| ${cells.join(" | ")} |`
const getTable = (header, rows) => [
  getRow(header),
  getRow(header.map(() => "---")),
  ...rows.map(getRow),
]
const AGREEMENT_LABEL = {
  matches: "✅ matches",
  close: "🟡 close (neighbouring class)",
  differs: "⚠️ differs",
  unknown: "❔ not enough data",
}

function getGrowthSentence(complexity) {
  if (!complexity.class) return "its growth rate could not be determined from this run"
  return `it grows ${complexity.notation} with workload size (measured exponent ${complexity.exponent.toFixed(2)})`
}

/**
 * @param {{ baselineMs: number, withPackageMs: number }} row - one end-to-end size.
 * @returns {boolean} whether the run measured the package adding time: a median at or below the baseline's is noise.
 */
function getMeasurable(row) {
  return row.withPackageMs > row.baselineMs
}

/**
 * @param {{ baselineMs: number, withPackageMs: number, cost: { opsPerSecondPerCore: number } }} row - one size.
 * @returns {string} the single-core ceiling of the overhead alone, or why there is none to state.
 */
function getCeiling(row) {
  return getMeasurable(row)
    ? `${Math.round(row.cost.opsPerSecondPerCore).toLocaleString("en-US")} ops/s`
    : "not measurable (no overhead measured)"
}

function getGlance(results) {
  const { analysis, metadata } = results
  const { typical, largest, typicalN } = analysis.cost
  const unit = metadata.workload.unit
  const lines = ["## What adopting this package costs", ""]
  if (!typical) {
    lines.push(
      "_The end-to-end benchmark produced no complete result at the typical workload size, so no cost summary is available. See the failed/skipped section._",
      "",
    )
    return lines
  }
  const overheadComplexity = analysis.complexity["end-to-end:with-package"]
  lines.push(
    `For a typical workload of **${String(typicalN)} ${unit}s** per operation, routing the work through \`${metadata.package.name}\` adds ${getMeasurable(typical) ? `**${formatMs(typical.overheadMs)}** per operation. Against a bare-minimum baseline, that is **${getAgainstBaseline(typical.overheadPercent)}**.` : "**no overhead this run could measure**. Its median was at or below the baseline's, which is run-to-run noise, not a speed-up."} Overall, ${getGrowthSentence(overheadComplexity)}. At list prices that is on the order of **${orderOfMagnitudeUsd(typical.cost.lowUsdPerMillion, typical.cost.highUsdPerMillion)} per million operations** of compute.`,
    "",
    "> The relative figure and the growth class are the steadier ones. Both come from the same run, so they depend far less on the machine than a time does. Runtime behaviour and contention on the runner still move them. The growth class is an empirical fit to the sizes tested, not a proof of asymptotic complexity. Dollar figures are **order-of-magnitude** estimates from published list prices on shared hardware (see _Cost model_ below). They show scale, not a budget.",
    "",
  )
  const bundle = Object.values(metadata.bundleSizes ?? {}).reduce(
    (sum, size) => sum + (size.gzipBytes ?? 0),
    0,
  )
  lines.push(
    ...getTable(
      ["Cost", `Typical (${String(typicalN)} ${unit}s)`, `Largest (${String(largest.n)} ${unit}s)`],
      [
        ["Added latency per operation", formatMs(typical.overheadMs), formatMs(largest.overheadMs)],
        [
          "Added latency, relative to baseline",
          getPercent(typical.overheadPercent),
          getPercent(largest.overheadPercent),
        ],
        [
          "Added CPU time per operation",
          formatMs(typical.overheadCpuMs),
          formatMs(largest.overheadCpuMs),
        ],
        [
          "Added memory per operation (heap delta)",
          formatBytes(typical.overheadHeapBytes),
          formatBytes(largest.overheadHeapBytes),
        ],
        [
          "Compute cost per 1M operations (order of magnitude)",
          orderOfMagnitudeUsd(typical.cost.lowUsdPerMillion, typical.cost.highUsdPerMillion),
          orderOfMagnitudeUsd(largest.cost.lowUsdPerMillion, largest.cost.highUsdPerMillion),
        ],
        [
          "Single-core throughput ceiling of the overhead alone",
          getCeiling(typical),
          getCeiling(largest),
        ],
        ...(bundle > 0
          ? [
              [
                "Shipped code parsed at every cold start (gzip)",
                formatBytes(bundle),
                formatBytes(bundle),
              ],
            ]
          : []),
      ],
    ),
    "",
  )
  return lines
}

function getEndToEndSection(results, suite) {
  const { analysis, metadata } = results
  const unit = metadata.workload.unit
  const lines = ["## 1. End-to-end: the package's total impact", ""]
  lines.push(suite.endToEnd.purpose, "")
  lines.push(`- **Baseline (no package):** ${suite.endToEnd.baseline.description}`)
  lines.push(`- **With the package:** ${suite.endToEnd.withPackage.description}`, "")
  lines.push(
    "Both sides use empty or minimal functions on purpose. The difference is then the package's own cost, not the cost of the work an application would plug into it. Real applications add their own work on top; this is the floor the package imposes.",
    "",
  )
  // defineSuite requires at least one variable, so this table is always present.
  lines.push(
    "**Variables that could change this result**",
    "",
    ...getTable(
      ["Variable", "How it is handled", "What it is"],
      suite.endToEnd.variables.map((v) => [
        v.name,
        v.how === "fixed" ? `fixed at ${JSON.stringify(v.value)}` : v.how,
        v.description,
      ]),
    ),
    "",
  )
  lines.push(
    "The baseline is an empty or minimal function, so it costs almost nothing. The _relative_ overhead can then look enormous (shown as a multiple of the baseline). Read the absolute columns (time, CPU and dollars added): they are what a bill and a latency budget are made of.",
    "",
    ...getTable(
      [
        unit + "s",
        "Baseline",
        "With package",
        "Added",
        "Added vs baseline",
        "Added CPU",
        "Est. $ / 1M ops",
      ],
      analysis.endToEnd.map((r) => [
        String(r.n),
        formatMs(r.baselineMs),
        formatMs(r.withPackageMs),
        formatMs(r.overheadMs),
        getPercent(r.overheadPercent),
        formatMs(r.overheadCpuMs),
        getRange(r.cost.lowUsdPerMillion, r.cost.highUsdPerMillion),
      ]),
    ),
    "",
  )
  const complexity = analysis.complexity["end-to-end:with-package"]
  if (complexity?.class) {
    lines.push(
      `**How the total grows:** ${complexity.notation} (${complexity.class}), exponent ${complexity.exponent.toFixed(2)} over ${String(complexity.points)} sizes.`,
      "",
    )
  }
  return lines
}

function groupTable(group, unit) {
  const header = [getPlural(unit), "Median", "p95", "CPU (median)", "Heap Δ", "Ops/s"]
  const rows = Object.values(group.tiers).map((entry) =>
    entry.status === "completed"
      ? [
          String(entry.inputs[unit]),
          formatMs(entry.durationMs.medianMs),
          formatMs(entry.durationMs.p95Ms),
          formatMs(entry.cpuMs.medianMs),
          formatBytes(entry.heapDeltaBytes),
          entry.opsPerSecond === null
            ? "n/a"
            : Math.round(entry.opsPerSecond).toLocaleString("en-US"),
        ]
      : [
          String(entry.inputs[unit]),
          // A `|` would end the table cell; escaped, it reads as itself. Backslashes are escaped first, so a
          // message's own `\|` cannot turn the added escape into an escaped backslash.
          `❌ ${getPublicMessage(entry.error?.message ?? "failed")
            .split("\\")
            .join("\\\\")
            .split("|")
            .join("\\|")}`,
          "",
          "",
          "",
          "",
        ],
  )
  return getTable(header, rows)
}

/**
 * @param {object} fn - a function entry.
 * @param {string} unit - the suite's own unit.
 * @returns {string[]} every variable the function is swept over: the unit, then each other.
 */
function getVariablesOf(fn, unit) {
  return [unit, ...(fn.sweeps ?? []).map((sweep) => sweep.variable)]
}

function getFunctionsSection(results, suite) {
  const { analysis, metadata } = results
  const unit = metadata.workload.unit
  const lines = ["## 2. Function by function", ""]
  lines.push(
    "Every function the package exposes is measured on its own across the full size ladder. Its measured growth rate is then compared with the big-O we documented for it. A function whose measured class **differs** from its documented one is the most useful thing in this report. Either the documentation or the code is wrong.",
    "",
  )

  const summary = []
  for (const fn of suite.functions) {
    for (const variant of fn.variants?.length ? fn.variants : [undefined]) {
      for (const variable of getVariablesOf(fn, unit)) {
        const group = formatGroupName(
          fn.id,
          variant?.name,
          variable === unit ? undefined : variable,
        )
        const found = results.results[group]
        const measured = analysis.complexity[group]
        // A function measured on a shorter ladder shows its nearest measured size, labelled.
        const getAt = (target) => {
          const done = Object.values(found?.tiers ?? {}).filter(
            (entry) => entry.status === "completed",
          )
          const nearest = done.sort(
            (a, b) => Math.abs(a.inputs[variable] - target) - Math.abs(b.inputs[variable] - target),
          )[0]
          if (!nearest) return "n/a"
          const text = formatMs(nearest.durationMs.medianMs)
          return nearest.inputs[variable] === target
            ? text
            : `${text} (at ${String(nearest.inputs[variable])})`
        }
        summary.push([
          `\`${fn.name}\`${variant ? ` (${variant.name})` : ""}`,
          variable,
          // The unit is never a sweep (the definition rejects one), so it falls through to the function's own.
          COMPLEXITY_NOTATION[getExpectation(fn, variant, variable).expectedComplexity],
          measured?.notation ?? "n/a",
          AGREEMENT_LABEL[measured?.agreement ?? "unknown"],
          getAt(analysis.cost.typicalN),
          getAt(metadata.tiers[metadata.tiers.length - 1]),
        ])
      }
    }
  }
  lines.push(
    ...getTable(
      [
        "Function",
        "Varies",
        "Documented",
        "Measured",
        "Agreement",
        `At ${String(analysis.cost.typicalN)}`,
        `At ${String(metadata.tiers[metadata.tiers.length - 1])}`,
      ],
      summary,
    ),
    "",
  )
  const differing = Object.entries(analysis.complexity).filter(
    ([, value]) => value.agreement === "differs", // only documented functions carry an agreement
  )
  if (differing.length > 0) {
    lines.push(
      "> **Needs attention.** These functions grow at a different rate than documented. Either the code regressed or the documentation is wrong. Decide which, then fix it:",
      ">",
      ...differing.map(
        ([group, value]) =>
          `> - \`${describeGroup(group).name}\` (varying ${value.variable}): documented ${value.expectedNotation}, measured ${value.notation} (exponent ${value.exponent.toFixed(2)})`,
      ),
      "",
    )
  }

  const unknown = Object.entries(analysis.complexity).filter(([, value]) => value.class === null)
  if (unknown.length > 0) {
    lines.push(
      "> **Could not be determined.** The big-O of these could not be measured, so they are not checked against their documentation:",
      ">",
      ...unknown.map(
        ([group, value]) =>
          `> - \`${describeGroup(group).name}\` (varying ${value.variable}): ${explainUndetermined(value)}`,
      ),
      "",
    )
  }

  for (const fn of suite.functions) {
    // A plain heading: TypeDoc gives a code-span heading the id "_", so a #link to it would differ from GitHub's.
    lines.push(`### ${fn.name}`, "")
    lines.push(`**Why we benchmark it.** ${fn.why}`, "")
    lines.push(`**What poor performance would mean.** ${fn.poorPerformanceMeans}`, "")
    lines.push(
      `**Expected growth: ${COMPLEXITY_NOTATION[fn.expectedComplexity]}.** ${fn.complexityReason}`,
      "",
    )
    if (fn.tiers) {
      lines.push(`**Measured on a shorter ladder (${fn.tiers.join(", ")}).** ${fn.tiersReason}`, "")
    }
    lines.push(
      "**Variables that could change its cost**",
      "",
      ...getTable(
        ["Variable", "How it is handled", "What it is"],
        fn.variables.map((v) => [
          v.name,
          v.how === "fixed" ? `fixed at ${JSON.stringify(v.value)}` : v.how,
          v.description,
        ]),
      ),
      "",
    )
    if (fn.notCovered?.length) {
      lines.push(
        "**Deliberately not covered**",
        "",
        ...fn.notCovered.map((item) => `- **${item.name}**: ${item.reason}`),
        "",
      )
    }
    if (fn.inEndToEnd) lines.push(`**In the end-to-end run:** ${fn.inEndToEnd.description}`, "")
    for (const variant of fn.variants?.length ? fn.variants : [undefined]) {
      if (variant) {
        lines.push(`#### Variant ${variant.name}`, "", variant.description, "")
        if (variant.expectedComplexity !== undefined) {
          lines.push(
            `**Expected for this variant: ${COMPLEXITY_NOTATION[variant.expectedComplexity]}.** ${variant.complexityReason}`,
            "",
          )
        }
      }
      for (const variable of getVariablesOf(fn, unit)) {
        const other = variable === unit ? undefined : variable
        const group = formatGroupName(fn.id, variant?.name, other)
        const measured = analysis.complexity[group]
        if (other !== undefined) {
          const sweep = fn.sweeps.find((candidate) => candidate.variable === other)
          // One level below what it sits under: the function (h3), or the variant (h4) when there is one.
          lines.push(
            `${variant ? "#####" : "####"} Varying ${other}`,
            "",
            sweep.description,
            "",
            `**Expected: ${COMPLEXITY_NOTATION[sweep.expectedComplexity]}.** ${sweep.complexityReason}`,
            "",
          )
        }
        if (measured?.class) {
          lines.push(
            `**Measured: ${measured.notation}** (exponent ${measured.exponent.toFixed(2)}, ${String(measured.points)} sizes): ${AGREEMENT_LABEL[measured.agreement]}.`,
            "",
          )
        }
        if (results.results[group]) lines.push(...groupTable(results.results[group], variable), "")
      }
    }
  }
  return lines
}

function getContributionSection(results) {
  const { analysis, metadata } = results
  const unit = metadata.workload.unit
  const lines = ["## 3. What makes up one end-to-end operation", ""]
  if (analysis.contribution.length === 0) {
    lines.push(
      "_No function declared how it is used in the end-to-end run (`inEndToEnd`), so there is nothing to attribute._",
      "",
    )
    return lines
  }
  lines.push(
    "Each function's measured cost is multiplied by how many times one end-to-end operation calls it. A function measured on its own includes everything it calls. So where one attributed function calls another, the nested time is subtracted from the caller (its _exclusive_ time). Every moment of the operation then belongs to at most one row. Shares are measured against the whole operation with the package, a figure measured directly. They are not measured against the _added_ time, which is the small difference of two noisy medians. They are estimates (each function was measured separately); the remainder is shown as _unattributed_.",
    "",
  )
  for (const n of [analysis.cost.typicalN, metadata.tiers[metadata.tiers.length - 1]]) {
    const total = analysis.endToEnd.find((r) => r.n === n)
    if (!total) continue
    const rows = analysis.contribution
      .map((c) => ({ c, r: c.rows.find((x) => x.n === n) }))
      .filter((x) => x.r)
      .sort((a, b) => b.r.exclusiveMs - a.r.exclusiveMs)
    const attributed = rows.reduce((sum, x) => sum + x.r.exclusiveMs, 0)
    const unattributed = Math.max(0, total.withPackageMs - attributed)
    lines.push(
      `**At ${String(n)} ${unit}s** (whole operation: ${formatMs(total.withPackageMs)})`,
      "",
    )
    lines.push(
      ...getTable(
        [
          "Function",
          "Calls / operation",
          "Time if called that often",
          "Exclusive time",
          "Share of operation",
        ],
        [
          ...rows.map((x) => [
            `\`${x.c.id}\``,
            String(x.r.calls),
            formatMs(x.r.estimatedMs),
            formatMs(x.r.exclusiveMs),
            getPercent(x.r.shareOfTotal === null ? null : x.r.shareOfTotal * 100),
          ]),
          [
            "_unattributed_",
            "",
            "",
            formatMs(unattributed),
            getPercent((unattributed / total.withPackageMs) * 100), // 0 / 0 is not finite, so it shows n/a
          ],
        ],
      ),
      "",
    )
  }
  return lines
}

function getFailures(results) {
  const failed = []
  for (const [group, value] of Object.entries(results.results)) {
    for (const [tier, entry] of Object.entries(value.tiers)) {
      if (entry.status !== "completed")
        failed.push(
          `- **${group}** at ${tier}: ${entry.error?.name ?? entry.status}: ${getPublicMessage(entry.error?.message ?? "")}`,
        )
    }
  }
  return failed.length === 0 ? [] : ["## Failed measurements", "", ...failed, ""]
}

function getFooter(results, docs) {
  const { metadata } = results
  const e = metadata.environment
  const rates = metadata.costRates
  return [
    "## Cost model",
    "",
    `Estimates use two bracketing price shapes. **Low** is CPU-priced compute (${formatUsd(rates.vCpuHourUsd)} per vCPU-hour, billed on CPU time). **High** is duration-and-memory-priced functions (${formatUsd(rates.gbSecondUsd)} per GB-second, billed on wall time, at least ${String(rates.minMemoryMb)} MB reserved). Both are rounded list prices and change over time. Override them in \`benchmark.config.json\` → \`costRates\` to match your platform and negotiated pricing.`,
    "",
    "## Environment and method",
    "",
    `- Run: \`${metadata.timing.startedAtUtc}\` → \`${metadata.timing.finishedAtUtc}\` (${String(Math.round(metadata.timing.totalSuiteDurationMs / 1000))} s), ${metadata.generatedBy}`,
    `- Machine: ${e.cpuModel ?? "unknown CPU"}, ${String(e.logicalCores)} logical core(s)${e.physicalCores ? ` (${String(e.physicalCores)} physical)` : ""}, ${String(e.totalMemoryMb)} MB RAM, ${e.platform}/${e.processArch}, Node ${e.nodeVersion}, ${e.runner}`,
    `- Git: \`${metadata.git.gitCommit ?? "unknown"}\` on \`${metadata.git.gitBranch ?? "unknown"}\`${metadata.git.gitDirty ? " (uncommitted changes)" : ""}`,
    `- Sizes: ${metadata.tiers.join(", ")} ${metadata.workload.unit}s: ${metadata.workload.description}`,
    "",
    `**Do not compare these numbers with another machine's, another day's, or another package's.** They show how _this_ package's cost changes between runs on comparable hardware. They also show how it scales with size. See [READING-BENCHMARKS.md](${docs}READING-BENCHMARKS.md).`,
    "",
  ]
}

/**
 * Renders a results object as the human-readable Markdown report.
 *
 * @remarks
 * The report leads with cost: what adopting the package adds to one operation, to a bill and to a cold
 * start. It then shows each function on its own and which functions make up the end-to-end total. Every
 * number is one run's measurement on one machine, and the report says so and warns against comparing it
 * with another machine's. Dollar figures are labelled order-of-magnitude estimates. `docsPath` is the
 * folder, relative to the report, that holds `READING-BENCHMARKS.md`; it defaults to the report's own
 * folder. The function returns a string and writes no file.
 *
 * @param {object} results - a results object from runSuite.
 * @param {object} suite - the suite that produced it (for the documentation text).
 * @param {{ docsPath?: string }} [options] - where the reading guide lives relative to the report (default: next to it).
 * @returns {string} the Markdown report.
 * @throws TypeError when `results` lacks the `metadata` section {@link runSuite} writes. Pass a results
 *   object that passes {@link validateResults}.
 * @example
 * ```ts
 * import { renderReport, type Suite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * declare const results: unknown
 * declare const suite: Suite
 * const markdown = renderReport(results, suite, { docsPath: "docs" })
 * console.log(markdown.startsWith("# "))
 * ```
 *
 * @see {@link runSuite}
 * @see `benchmarks/READING-BENCHMARKS.md`
 */
export function renderReport(results, suite, options = {}) {
  const docs = options.docsPath ? `${options.docsPath}/` : ""
  const name = results.metadata.package.name
  return [
    `# ${name}: performance and cost report`,
    "",
    `What does adopting this package add to latency, CPU, memory and compute spend, and how does that grow with workload? Three views, from the whole to the part: **(1)** the end-to-end total, **(2)** every function on its own, **(3)** which functions make up the total. New to benchmarks? Read [READING-BENCHMARKS.md](${docs}READING-BENCHMARKS.md) first.`,
    "",
    ...getGlance(results),
    ...getEndToEndSection(results, suite),
    ...getFunctionsSection(results, suite),
    ...getContributionSection(results),
    ...getFailures(results),
    ...getFooter(results, docs),
  ].join("\n")
}
