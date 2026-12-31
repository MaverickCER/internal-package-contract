// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Runs a defined suite and produces the results object. It holds raw per-tier measurements for every group,
// plus an `analysis` section that turns those measurements into what the checks and reports read:
//   1. endToEnd: what adopting the package adds to one operation, at every size
//   2. complexity: how each group scales, and whether that matches its documented big-O (`judgeAgreement`)
//   3. contribution: which functions make up the end-to-end operation, and how much time each is
//                      responsible for (nested calls counted once, against the operation's total)
//   4. cost: the estimated price at the typical and the largest size
//   5. coverage: what each benchmark covers of the public functions, which `BenchmarkCoverage` reads
//
// Every group varies one variable: the suite's unit, or one other variable with the rest held at base values.
// So each group has one growth class. `judgeAgreement` calls neighbouring classes "close" and two or more apart
// "differs"; only "differs" fails the complexity gate (gates.mjs). `--quick` swaps in `QUICK_TIERS` and short
// sampling, for a smoke test and not for results that are committed.

import { classifyGroup, MIN_R_SQUARED } from "../classify-complexity.mjs"
import { estimateCost, DEFAULT_RATES } from "./cost-model.mjs"
import { collectBundleSizes, collectEnvironment, collectGit } from "./environment.mjs"
import { computeDurationStats, computePairedStats, sample, samplePaired } from "./measure.mjs"
import { COMPLEXITY_NOTATION, getExpectation, formatGroupName, parseGroup } from "./define.mjs"
import { QUICK_TIERS, formatTierName } from "./tiers.mjs"

/**
 * The version of the results file shape, currently 4.
 *
 * @remarks
 * {@link runSuite} writes it to `metadata.schemaVersion`, and {@link validateResults} refuses a results
 * file whose value differs.
 *
 * @example
 * ```ts
 * import { RESULTS_SCHEMA_VERSION } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(RESULTS_SCHEMA_VERSION) // 4
 * ```
 *
 * @see {@link validateResults}
 */
export const RESULTS_SCHEMA_VERSION = 4

const CLASS_ORDER = Object.keys(COMPLEXITY_NOTATION)

/**
 * Which process produced a results file: the workflow and run in CI, else the local command. In CI
 * a number then traces back to the job that measured it.
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function getGeneratedBy(env) {
  if (!env["CI"]) return "npm run benchmark"
  const workflow = env["GITHUB_WORKFLOW"]
  const run = env["GITHUB_RUN_ID"]
  return workflow && run ? `ci: ${workflow} (run ${run})` : "ci"
}

function getMedian(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/**
 * Says how closely a measured growth class agrees with the documented one.
 *
 * @remarks
 * Classes are compared by their distance in the order of {@link COMPLEXITY_NOTATION}. The same class is
 * `matches`. Neighbouring classes are `close`, since a bounded ladder cannot reliably tell constant from
 * logarithmic or linear from linearithmic. Two or more apart is `differs`. A measurement of `null` (no
 * class could be fitted) is `unknown`. Only `differs` fails the complexity gate. A class name outside
 * {@link ComplexityClass} gives a meaningless distance, so pass only valid names.
 *
 * @param {string | null} measured - the measured class.
 * @param {string} expected - the documented class.
 * @returns {"matches" | "close" | "differs" | "unknown"} the agreement.
 * @example
 * ```ts
 * import { judgeAgreement } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(judgeAgreement("linear", "linear")) // "matches"
 * console.log(judgeAgreement("linearithmic", "linear")) // "close"
 * console.log(judgeAgreement("quadratic", "linear")) // "differs"
 * console.log(judgeAgreement(null, "linear")) // "unknown"
 * ```
 *
 * @see {@link ComplexityClass}
 * @see {@link analyze}
 */
export function judgeAgreement(measured, expected) {
  if (measured === null) return "unknown"
  const distance = Math.abs(CLASS_ORDER.indexOf(measured) - CLASS_ORDER.indexOf(expected))
  if (distance === 0) return "matches"
  return distance === 1 ? "close" : "differs"
}

async function measureTier({ n, unit, held, setup, run, teardown, fresh, sampling, group }) {
  let ctx
  const build = async () => {
    ctx = setup ? await setup(n) : undefined
  }
  const options = { ...sampling }
  if (fresh) {
    options.prepare = build
    options.release = async () => teardown?.(ctx)
  } else {
    await build()
  }
  try {
    const raw = await sample(() => run(ctx), options)
    const durationMs = computeDurationStats(raw.wallMs, raw.configuration.warmupIterations)
    return {
      id: `${group}@${formatTierName(n)}`,
      status: "completed",
      inputs: { [unit]: n },
      ...getHeldField(held),
      durationMs,
      cpuMs: computeDurationStats(raw.cpuMs, raw.configuration.warmupIterations),
      heapDeltaBytes: getMedian(raw.heapDeltaBytes),
      opsPerSecond: durationMs.medianMs > 0 ? 1000 / durationMs.medianMs : null,
      configuration: raw.configuration,
    }
  } finally {
    if (!fresh) await teardown?.(ctx)
  }
}

/**
 * The fewest pairs to take at the suite's typical size. The overhead gate judges that tier. A
 * confidence interval on a handful of pairs is wide enough to hide a real regression.
 */
const TYPICAL_MIN_PAIRS = 10

/**
 * Measures the end-to-end pair tier by tier with {@link samplePaired}, interleaving baseline and
 * with-package samples. The per-pair difference (the package's overhead) then carries the run's
 * drift on neither side, and comes with a confidence interval. The two groups keep the shape a
 * separately measured group has; the with-package tier also records the paired statistics.
 * @param {{ tiers: readonly number[], unit: string, suite: object, sampling: object, onProgress?: (line: string) => void }} input
 * @returns {Promise<{ baseline: object, withPackage: object }>} the two groups.
 */
async function measureEndToEndPair({ tiers, unit, suite, sampling, onProgress }) {
  const groups = { baseline: {}, withPackage: {} }
  const names = { baseline: "end-to-end:baseline", withPackage: "end-to-end:with-package" }
  for (const n of tiers) {
    onProgress?.(`${names.baseline} n=${String(n)}`)
    onProgress?.(`${names.withPackage} n=${String(n)}`)
    const ctx = Object.create(null)
    const sides = Object.create(null)
    try {
      for (const key of ["baseline", "withPackage"]) {
        const side = suite.endToEnd[key]
        const build = async () => {
          ctx[key] = side.setup ? await side.setup(n) : undefined
        }
        const own = side.sampling?.instruments ? { instruments: side.sampling.instruments } : {}
        if (side.fresh === true) {
          sides[key] = {
            run: () => side.run(ctx[key]),
            prepare: build,
            release: async () => side.teardown?.(ctx[key]),
            ...own,
          }
        } else {
          await build()
          sides[key] = { run: () => side.run(ctx[key]), ...own }
        }
      }
      const options = {
        ...sampling,
        ...(suite.endToEnd.baseline.sampling ?? {}),
        ...(suite.endToEnd.withPackage.sampling ?? {}),
      }
      if (n === suite.workload.typicalN) {
        options.minIterations = Math.max(options.minIterations ?? 0, TYPICAL_MIN_PAIRS)
      }
      const raw = await samplePaired({ a: sides.baseline, b: sides.withPackage }, options)
      const getEntry = (group, data, extra) => {
        const durationMs = computeDurationStats(data.wallMs, raw.configuration.warmupIterations)
        return {
          id: `${group}@${formatTierName(n)}`,
          status: "completed",
          inputs: { [unit]: n },
          durationMs,
          cpuMs: computeDurationStats(data.cpuMs, raw.configuration.warmupIterations),
          heapDeltaBytes: getMedian(data.heapDeltaBytes),
          opsPerSecond: durationMs.medianMs > 0 ? 1000 / durationMs.medianMs : null,
          configuration: raw.configuration,
          ...extra,
        }
      }
      groups.baseline[formatTierName(n)] = getEntry(names.baseline, raw.a, {})
      groups.withPackage[formatTierName(n)] = getEntry(names.withPackage, raw.b, {
        paired: computePairedStats(raw.differenceMs),
      })
    } catch (error) {
      for (const key of ["baseline", "withPackage"]) {
        groups[key][formatTierName(n)] = {
          id: `${names[key]}@${formatTierName(n)}`,
          status: "failed",
          inputs: { [unit]: n },
          error: { name: error?.name ?? "Error", message: String(error?.message ?? error) },
        }
      }
    } finally {
      for (const key of ["baseline", "withPackage"]) {
        if (suite.endToEnd[key].fresh !== true) await suite.endToEnd[key].teardown?.(ctx[key])
      }
    }
  }
  return {
    baseline: { area: "end-to-end", tiers: groups.baseline },
    withPackage: { area: "end-to-end", tiers: groups.withPackage },
  }
}

/** @param {Record<string, number>} held @returns {{ held?: Record<string, number> }} the field, only when another variable was held. */
function getHeldField(held) {
  return Object.keys(held).length > 0 ? { held } : {}
}

/**
 * The value of every swept variable at one measurement. The swept one is at `n`; the others stay at
 * their base values (the suite's unit at `primaryValue`).
 * @param {{ suiteUnit: string, variable: string, primaryValue: number, benchmark: object }} context
 * @param {number} n - the size of the variable being swept.
 * @returns {Record<string, number>} every variable's value.
 */
export function getValuesAt({ suiteUnit, variable, primaryValue, benchmark }, n) {
  const values = { [suiteUnit]: primaryValue }
  for (const sweep of benchmark.sweeps ?? []) values[sweep.variable] = sweep.baseValue
  values[variable] = n
  return values
}

/**
 * @param {object | undefined} context - see {@link getValuesAt}; `undefined` for a group with one variable.
 * @param {string} variable - the variable being swept.
 * @param {number} n
 * @returns {Record<string, number>} the values of every other variable at this size.
 */
function getHeldAt(context, variable, n) {
  return Object.fromEntries(
    Object.entries(getValuesAt(context, n)).filter(([name]) => name !== variable),
  )
}

async function measureGroup({
  group,
  area,
  tiers,
  unit,
  benchmark,
  variant,
  sampling,
  onProgress,
  context,
}) {
  const entries = Object.create(null)
  for (const n of tiers) {
    onProgress?.(`${group} n=${String(n)}`)
    try {
      entries[formatTierName(n)] = await measureTier({
        n,
        unit,
        held: getHeldAt(context, unit, n),
        group,
        setup: benchmark.setup
          ? (size) =>
              benchmark.setup(size, variant?.options, {
                variable: unit,
                values: getValuesAt(context, size),
              })
          : undefined,
        run: (ctx) => benchmark.run(ctx),
        teardown: benchmark.teardown,
        fresh: benchmark.fresh === true,
        sampling: { ...sampling, ...(benchmark.sampling ?? {}) },
      })
    } catch (error) {
      entries[formatTierName(n)] = {
        id: `${group}@${formatTierName(n)}`,
        status: "failed",
        inputs: { [unit]: n },
        ...getHeldField(getHeldAt(context, unit, n)),
        error: { name: error?.name ?? "Error", message: String(error?.message ?? error) },
      }
    }
  }
  return { area, tiers: entries }
}

/** Compact `{ tier: { medianMs, inputs } }` view of one group, the shape classify-complexity reads. */
function getMeasurementsOf(group) {
  return Object.fromEntries(
    Object.entries(group.tiers)
      .filter(([, entry]) => entry.status === "completed")
      .map(([tier, entry]) => [
        tier,
        { medianMs: entry.durationMs.medianMs, inputs: entry.inputs },
      ]),
  )
}

function getCompletedAt(group, n) {
  const entry = group?.tiers[formatTierName(n)]
  return entry?.status === "completed" ? entry : undefined
}

/**
 * Runs a defined suite and returns the results object.
 *
 * @remarks
 * The results hold raw per-tier measurements for every group (the end-to-end baseline and with-package
 * pair, then each function, variant and swept variable), plus an `analysis` section from {@link analyze}.
 * The end-to-end pair is sampled interleaved. A tier whose operation throws is recorded with
 * `status: "failed"` and its error; the run goes on and the promise does not reject for it.
 *
 * Options: `quick` swaps in {@link QUICK_TIERS} and short sampling (`targetDurationMs` 80, `maxIterations`
 * 20); `tiers` and `sampling`, when given, take precedence over that; `only` limits the run to the listed
 * function ids, and `"end-to-end"` names the pair (an empty list runs everything); `rates` overrides
 * {@link DEFAULT_RATES}; `root` (default the working directory) is where the git state and the
 * `bundleFiles` are read from; `onProgress` is told each group and size as it starts; `now` (default a new
 * `Date`) supplies the clock for the timing metadata.
 *
 * Reads and runs: it executes the suite's own `setup`, `run` and `teardown` in this process, so run only a
 * suite you trust. It collects the machine description (including the physical core count, read with
 * `sysctl` on macOS and from `/proc/cpuinfo` on Linux), runs `git` in `root` to record the commit, branch
 * and dirty state, and reads and gzips the `bundleFiles` under `root`. It writes no file: the caller writes
 * the returned object.
 *
 * @param {object} suite - a suite returned by defineSuite.
 * @param {{ quick?: boolean, only?: readonly string[], sampling?: object, rates?: object, root?: string, bundleFiles?: readonly string[], onProgress?: (message: string) => void, now?: () => Date }} [options] - run controls.
 * @returns {Promise<object>} the complete results object (schema version 4).
 * @throws TypeError when `suite` is not a suite from {@link defineSuite}. Failures inside benchmarked
 *   functions are recorded in the results, not thrown.
 * @example
 * ```ts
 * import { QUICK_TIERS, defineSuite, runSuite, validateResults } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const suite = defineSuite({
 *   package: { name: "my-package" },
 *   workload: { unit: "record", description: "One record in the input list." },
 *   endToEnd: {
 *     purpose: "Shows what routing records through the package adds to a plain loop over them.",
 *     baseline: { description: "Loops over the records without the package.", run: () => 0 },
 *     withPackage: { description: "Handles the same records through the package.", run: () => 0 },
 *     variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *   },
 *   functions: [
 *     {
 *       id: "count",
 *       name: "count",
 *       why: "Counting is the one operation the package performs on every record.",
 *       poorPerformanceMeans: "A slow count delays every request that reads records.",
 *       expectedComplexity: "constant",
 *       complexityReason: "It returns a length and never looks at the records themselves.",
 *       variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *       run: () => 0,
 *     },
 *   ],
 * })
 * const results = await runSuite(suite, { quick: true, tiers: QUICK_TIERS.slice(0, 4), sampling: { targetDurationMs: 10 } })
 * console.log(validateResults(results)) // []
 * ```
 *
 * @see {@link defineSuite}
 * @see {@link analyze}
 * @see {@link validateResults}
 * @see {@link renderReport}
 */
export async function runSuite(suite, options = {}) {
  const now = options.now ?? (() => new Date())
  const startedAt = now()
  const tiers = options.tiers ?? (options.quick ? QUICK_TIERS : suite.tiers)
  const unit = suite.workload.unit
  const sampling =
    options.sampling ?? (options.quick ? { targetDurationMs: 80, maxIterations: 20 } : {})
  const getSelected = (id) =>
    !options.only || options.only.length === 0 || options.only.includes(id)
  const results = Object.create(null)

  if (getSelected("end-to-end")) {
    const pair = await measureEndToEndPair({
      tiers,
      unit,
      suite,
      sampling,
      onProgress: options.onProgress,
    })
    results["end-to-end:baseline"] = pair.baseline
    results["end-to-end:with-package"] = pair.withPackage
  }

  for (const benchmark of suite.functions) {
    if (!getSelected(benchmark.id)) continue
    const variants = benchmark.variants?.length ? benchmark.variants : [undefined]
    const benchmarkTiers = benchmark.tiers ?? tiers
    for (const variant of variants) {
      // The suite's unit first, then each other variable the function declares, one at a time. The
      // rest stay at their base values, so every group has one variable and one growth class.
      const sweeps = [
        { variable: unit, tiers: benchmarkTiers, primaryValue: suite.workload.typicalN },
        ...(benchmark.sweeps ?? []).map((sweep) => ({
          variable: sweep.variable,
          tiers: sweep.tiers ?? benchmarkTiers,
          primaryValue: sweep.primaryValue ?? suite.workload.typicalN,
        })),
      ]
      for (const { variable, tiers: ladder, primaryValue } of sweeps) {
        const group = formatGroupName(
          benchmark.id,
          variant?.name,
          variable === unit ? undefined : variable,
        )
        results[group] = await measureGroup({
          group,
          area: "function",
          tiers: ladder,
          unit: variable,
          benchmark,
          variant,
          sampling,
          onProgress: options.onProgress,
          context: { suiteUnit: unit, variable, primaryValue, benchmark },
        })
      }
    }
  }

  const analysis = analyze({ suite, results, tiers, rates: options.rates })

  // Derived: the overhead the package adds, as its own group so history/summary/page can chart and classify it.
  if (analysis.endToEnd.length > 0) {
    results["end-to-end:overhead"] = {
      area: "end-to-end",
      derived: true,
      tiers: Object.fromEntries(
        analysis.endToEnd
          .filter((row) => row.overheadMs > 0)
          .map((row) => [
            formatTierName(row.n),
            {
              id: `end-to-end:overhead@${formatTierName(row.n)}`,
              status: "completed",
              derived: true,
              inputs: { [unit]: row.n },
              durationMs: { medianMs: row.overheadMs },
            },
          ]),
      ),
    }
  }

  const finishedAt = now()
  const root = options.root ?? process.cwd()
  return {
    metadata: {
      schemaVersion: RESULTS_SCHEMA_VERSION,
      package: suite.package,
      workload: suite.workload,
      tiers,
      environment: collectEnvironment(),
      git: collectGit(root),
      bundleSizes: collectBundleSizes(root, options.bundleFiles ?? suite.package.bundleFiles ?? []),
      costRates: { ...DEFAULT_RATES, ...options.rates },
      timing: {
        startedAtUtc: startedAt.toISOString(),
        finishedAtUtc: finishedAt.toISOString(),
        totalSuiteDurationMs: finishedAt.getTime() - startedAt.getTime(),
      },
      generatedBy: getGeneratedBy(process.env),
      versions: {
        ...(suite.package.version ? { [suite.package.name]: suite.package.version } : {}),
      },
    },
    results,
    analysis,
  }
}

/**
 * Derives the analyses from raw measurements: growth class per group, end-to-end overhead, each function's
 * contribution, cost, and coverage.
 *
 * @remarks
 * Pure; exported so it can be tested directly. {@link runSuite} calls it and stores the result under
 * `analysis`. Each group is classified from its completed tiers. The overhead at a size is the median
 * per-pair difference when the with-package side was measured paired, and otherwise the difference of the
 * two medians, never below zero. A function's contribution multiplies its own time by how often one
 * operation calls it, subtracts the time of the functions it names in `inEndToEnd.includes`, and takes its
 * share of the operation's total. The `cost` section reports the tier nearest the suite's typical size and
 * the largest tier.
 *
 * @param {{ suite: object, results: object, tiers: readonly number[], rates?: object }} input - the suite, its raw `results`, the tiers measured.
 * @returns {{ complexity: object, endToEnd: object[], contribution: object[], cost: object, coverage: object }} the analyses.
 * @throws TypeError when `suite` or `results` is not the shape {@link runSuite} produces. Pass a suite from
 *   {@link defineSuite} and results from {@link runSuite}.
 * @example
 * ```ts
 * import { analyze } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const suite = { workload: { unit: "record", typicalN: 20 }, functions: [] }
 * const analysis = analyze({ suite, results: {}, tiers: [20, 40, 80, 160] })
 * console.log(analysis.endToEnd.length) // 0
 * ```
 *
 * @see {@link runSuite}
 */
export function analyze({ suite, results, tiers, rates }) {
  const complexity = Object.create(null)
  for (const [group, value] of Object.entries(results)) {
    if (value.derived) continue
    const classification = classifyGroup(getMeasurementsOf(value))
    const parts = parseGroup(group)
    const documented = parts && suite.functions.find((fn) => fn.id === parts.id)
    const variant = documented?.variants?.find((candidate) => candidate.name === parts.variant)
    const expected = documented
      ? getExpectation(documented, variant, parts.variable).expectedComplexity
      : undefined
    const unmeasured = Object.entries(value.tiers)
      .filter(([, entry]) => entry.status !== "completed")
      .map(([tier, entry]) => ({
        tier,
        status: entry.status,
        ...((entry.error?.message ?? entry.reason)
          ? { message: entry.error?.message ?? entry.reason }
          : {}),
      }))
    complexity[group] = {
      class: classification.complexityClass,
      exponent: classification.exponent,
      rSquared: classification.rSquared ?? null,
      ...(classification.reason ? { reason: classification.reason } : {}),
      variable: parts?.variable ?? suite.workload.unit,
      ...(classification.reason === "insufficient-data" && classification.discarded.length > 0
        ? { discarded: classification.discarded }
        : {}),
      ...(classification.size === undefined ? {} : { size: classification.size }),
      ...(unmeasured.length > 0 ? { unmeasured } : {}),
      ...(classification.reason === "poor-fit" ? { minRSquared: MIN_R_SQUARED } : {}),
      notation: classification.complexityClass
        ? COMPLEXITY_NOTATION[classification.complexityClass]
        : null,
      points: classification.points,
      ...(expected
        ? {
            expected,
            expectedNotation: COMPLEXITY_NOTATION[expected],
            agreement: judgeAgreement(classification.complexityClass, expected),
          }
        : {}),
    }
  }

  // What the suite says it covers of the package's public functions, so a check can compare it with the API
  // without importing the suite.
  const coverage = {
    benchmarks: suite.functions
      .filter((fn) => fn.covers !== undefined)
      .map((fn) => ({ id: fn.id, covers: fn.covers })),
    notBenchmarked: suite.notBenchmarked ?? {},
  }

  const baseline = results["end-to-end:baseline"]
  const withPackage = results["end-to-end:with-package"]
  const endToEnd = []
  for (const n of tiers) {
    const base = getCompletedAt(baseline, n)
    const full = getCompletedAt(withPackage, n)
    if (!base || !full) continue
    // Paired samples give the overhead directly: the median per-pair difference, with its interval.
    // A results file measured before pairing falls back to the difference of two medians.
    const paired = full.paired
    const overheadMs = Math.max(
      0,
      paired ? paired.medianMs : full.durationMs.medianMs - base.durationMs.medianMs,
    )
    const overheadCpuMs = Math.max(0, full.cpuMs.medianMs - base.cpuMs.medianMs)
    const heapBytes = Math.max(0, full.heapDeltaBytes - base.heapDeltaBytes)
    const baselineMs = base.durationMs.medianMs
    const ci95Ms = typeof paired?.ci95Ms === "number" ? paired.ci95Ms : null
    endToEnd.push({
      n,
      baselineMs,
      withPackageMs: full.durationMs.medianMs,
      overheadMs,
      overheadPercent: baselineMs > 0 ? (overheadMs / baselineMs) * 100 : null,
      overheadCi95Ms: ci95Ms,
      overheadCi95Percent: ci95Ms !== null && baselineMs > 0 ? (ci95Ms / baselineMs) * 100 : null,
      pairs: paired?.pairs ?? null,
      overheadCpuMs,
      overheadHeapBytes: heapBytes,
      cost: estimateCost({ wallMs: overheadMs, cpuMs: overheadCpuMs, heapBytes }, rates),
    })
  }

  // What each function costs per operation (its own measured time x how often one operation calls
  // it). A function measured on its own includes everything it calls. So a function that calls
  // another attributed one names it in `inEndToEnd.includes`, and the nested time is subtracted from
  // it. Every moment of the operation is then attributed to at most one function. Each share is of
  // the operation's measured total. The difference of two medians is noisy and can be zero or
  // negative, so no share is taken of it.
  const inclusive = new Map()
  for (const fn of suite.functions) {
    if (!fn.inEndToEnd) continue
    const variant = fn.inEndToEnd.variant ?? fn.variants?.[0]?.name
    const group = variant ? `fn:${fn.id}@${variant}` : `fn:${fn.id}`
    const rows = new Map()
    for (const row of endToEnd) {
      const entry = getCompletedAt(results[group], row.n)
      if (!entry) continue
      const calls =
        typeof fn.inEndToEnd.callsPerOperation === "function"
          ? fn.inEndToEnd.callsPerOperation(row.n)
          : fn.inEndToEnd.callsPerOperation
      rows.set(row.n, {
        calls,
        estimatedMs: entry.durationMs.medianMs * calls,
        withPackageMs: row.withPackageMs,
      })
    }
    inclusive.set(fn.id, { fn, group, rows })
  }
  const contribution = []
  for (const { fn, group, rows } of inclusive.values()) {
    const out = []
    for (const [n, { calls, estimatedMs, withPackageMs }] of rows) {
      // Stryker disable next-line ArrayDeclaration: the mutant lists an id no function has, which adds nothing
      const nested = (fn.inEndToEnd.includes ?? []).reduce(
        (sum, id) => sum + (inclusive.get(id)?.rows.get(n)?.estimatedMs ?? 0),
        0,
      )
      const exclusiveMs = Math.max(0, estimatedMs - nested)
      out.push({
        n,
        calls,
        estimatedMs,
        exclusiveMs,
        shareOfTotal: withPackageMs > 0 ? exclusiveMs / withPackageMs : null,
      })
    }
    contribution.push({ id: fn.id, group, description: fn.inEndToEnd.description, rows: out })
  }

  // The tier nearest the declared typical size (a quick run may not include it).
  const typical = [...endToEnd].sort(
    (a, b) => Math.abs(a.n - suite.workload.typicalN) - Math.abs(b.n - suite.workload.typicalN),
  )[0]
  const typicalN =
    typical?.n ??
    [...tiers].sort(
      (a, b) => Math.abs(a - suite.workload.typicalN) - Math.abs(b - suite.workload.typicalN),
    )[0] ??
    suite.workload.typicalN
  const largest = endToEnd[endToEnd.length - 1]
  return { complexity, endToEnd, contribution, cost: { typicalN, typical, largest }, coverage }
}
