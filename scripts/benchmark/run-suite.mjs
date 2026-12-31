#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Runs a benchmark suite and writes its `results.json` and `BENCHMARKS.md`.
//
//   node run-suite.mjs <suite.mjs> [--quick] [--check] [--render] [--only a,b] [--typical-only] [--allow-failed] [--out <dir>] [--config <file>]
//
//   --check         load the suite and validate its documentation and shape; measure nothing
//   --render        re-derive `analysis` and BENCHMARKS.md from the stored results.json; measure nothing
//   --quick         the short size ladder (`QUICK_TIERS`) and brief sampling: a smoke test, never for committed results
//   --only          run only these benchmark ids (`end-to-end` for the end-to-end pair)
//   --typical-only  measure the suite's typical size alone, as a same-runner reference for the overhead gate
//   --allow-failed  write the results even when a case failed, recorded as `metadata.allowFailed: true`
//   --out           where to write; default: the suite's own directory in CI, `.benchmark-local/<suite>` elsewhere (`.benchmark-local` for benchmarks/suite.mjs)
//   --config        benchmark.config.json: { costRates?, bundleFiles?, root?, docsPath? }; default: next to the suite
//
// A suite that `defineSuite` refuses, or results that depart from the documented shape (kit/results-contract.mjs),
// exit 1 and write nothing. So does a run in which any case failed (its setup or run threw; runSuite records it as
// `status: "failed"` and goes on): each failed case is named on stderr, and only `--allow-failed` writes such results,
// marking them `metadata.allowFailed: true` so a partial run is never read as a whole one. A measuring run re-launches itself under `node --expose-gc`, so one sample's garbage
// is not billed to the next. `--render` is what `BenchmarkCoverage` asks for when committed results predate
// `analysis.coverage`.

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { renderReport } from "./kit/report.mjs"
import { analyze, runSuite } from "./kit/run.mjs"
import { validateResults } from "./kit/results-contract.mjs"
import { SuiteDefinitionError } from "./kit/define.mjs"
import { getDefaultOutput } from "./results-location.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

function parse(argv) {
  const options = {
    quick: false,
    check: false,
    only: [],
    suite: undefined,
    out: undefined,
    config: undefined,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--quick") options.quick = true
    else if (arg === "--check") options.check = true
    else if (arg === "--render") options.render = true
    else if (arg === "--only") options.only = (argv[++index] ?? "").split(",").filter(Boolean)
    else if (arg === "--typical-only") options.typicalOnly = true
    else if (arg === "--allow-failed") options.allowFailed = true
    else if (arg === "--out") options.out = argv[++index]
    else if (arg === "--config") options.config = argv[++index]
    else if (!arg.startsWith("--") && options.suite === undefined) options.suite = arg
    else
      throw new Error(
        `Unknown argument ${JSON.stringify(arg)}. Remove it or run the script with --help.`,
      )
  }
  return options
}

/**
 * @param {{ results: Record<string, { tiers?: Record<string, { id?: string, status?: string, error?: { name?: string, message?: string } }> }> }} results
 * @returns {string[]} one line per failed case: its id, then the error's name and message.
 */
function listFailedCases(results) {
  return Object.values(results.results).flatMap((group) =>
    Object.values(group.tiers ?? {})
      .filter((entry) => entry.status === "failed")
      .map(
        (entry) =>
          `${String(entry.id)}: ${String(entry.error?.name)}: ${String(entry.error?.message)}`,
      ),
  )
}

async function runMain() {
  const options = parse(process.argv.slice(2))
  if (!options.suite) {
    console.error(
      "Usage: node run-suite.mjs <suite.mjs> [--quick] [--check] [--only a,b] [--typical-only] [--allow-failed] [--out <dir>] [--config <file>]",
    )
    process.exitCode = 1
    return
  }

  if (!options.check && !options.render && typeof global.gc !== "function") {
    const relaunch = spawnSync(
      process.execPath,
      ["--expose-gc", ...process.execArgv, ...process.argv.slice(1)],
      {
        stdio: "inherit",
      },
    )
    process.exitCode = relaunch.status ?? 1
    return
  }

  const suitePath = path.resolve(options.suite)
  const outDir = path.resolve(options.out ?? getDefaultOutput(path.dirname(suitePath), process.env))
  const configPath = path.resolve(
    options.config ?? path.join(path.dirname(suitePath), "benchmark.config.json"),
  )
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {}
  const root = path.resolve(path.dirname(configPath), config.root ?? "..")

  let suite
  try {
    suite = (await import(pathToFileURL(suitePath).href)).default
  } catch (error) {
    if (error instanceof SuiteDefinitionError) {
      console.error(error.message)
      process.exitCode = 1
      return
    }
    throw error
  }

  if (options.check) {
    console.log(
      `Suite for ${suite.package.name} is valid: ${String(suite.functions.length)} documented function(s), ${String(suite.tiers.length)} sizes.`,
    )
    return
  }

  if (options.render) {
    const stored = existsSync(path.join(outDir, "results.json")) ? outDir : path.dirname(suitePath)
    const existing = JSON.parse(readFileSync(path.join(stored, "results.json"), "utf8"))
    // Re-derive the analysis from the stored measurements, so a documentation fix (an expected
    // complexity, a call count) is reflected without measuring again.
    existing.analysis = analyze({
      suite,
      results: existing.results,
      tiers: existing.metadata.tiers,
      rates: existing.metadata.costRates,
    })
    mkdirSync(outDir, { recursive: true })
    writeFileAtomic(path.join(outDir, "results.json"), `${JSON.stringify(existing, null, 2)}\n`)
    writeFileAtomic(
      path.join(outDir, "BENCHMARKS.md"),
      `${renderReport(existing, suite, { docsPath: config.docsPath })}\n`,
    )
    console.log(
      `Re-analyzed results.json and re-rendered ${path.join(outDir, "BENCHMARKS.md")} (nothing was measured)`,
    )
    return
  }

  const results = await runSuite(suite, {
    quick: options.quick,
    only: options.only,
    // The one size the overhead gate judges: what a same-runner reference needs, and nothing more.
    ...(options.typicalOnly ? { tiers: [suite.workload.typicalN] } : {}),
    rates: config.costRates,
    bundleFiles: config.bundleFiles,
    root,
    onProgress: (message) => process.stderr.write(`  ${message}\n`),
  })
  const violations = validateResults(results)
  if (violations.length > 0) {
    console.error(
      `The results do not match the documented output shape:\n${violations.map((v) => `- ${v}`).join("\n")}`,
    )
    process.exitCode = 1
    return
  }
  const failed = listFailedCases(results)
  if (failed.length > 0) {
    const list = failed.map((line) => `- ${line}`).join("\n")
    if (options.allowFailed !== true) {
      console.error(
        `${String(failed.length)} benchmark case(s) failed, so nothing was written:\n${list}\nFix each case, or pass --allow-failed to write the partial results (recorded as metadata.allowFailed).`,
      )
      process.exitCode = 1
      return
    }
    console.error(
      `${String(failed.length)} benchmark case(s) failed; --allow-failed wrote the partial results (metadata.allowFailed is true):\n${list}`,
    )
    results.metadata.allowFailed = true
  }
  mkdirSync(outDir, { recursive: true })
  writeFileAtomic(path.join(outDir, "results.json"), `${JSON.stringify(results, null, 2)}\n`)
  writeFileAtomic(
    path.join(outDir, "BENCHMARKS.md"),
    `${renderReport(results, suite, { docsPath: config.docsPath })}\n`,
  )
  console.log(
    `Wrote ${path.join(outDir, "results.json")} and ${path.join(outDir, "BENCHMARKS.md")}`,
  )
}

await runMain()
