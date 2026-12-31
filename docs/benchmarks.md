# Benchmarks

For a maintainer who benchmarks a package with the shared kit and wants to know what may fail a pull request.

[`scripts/benchmark/kit/`](../scripts/benchmark/kit) is the one way every package here benchmarks itself. A package
supplies a `suite.mjs` that imports its real functions and documents each one. The kit runs a ladder of doubling
sizes (ten by default) and measures wall time, CPU time and memory. It infers the big-O, prices the result, and
writes `results.json` (schema version 4, validated by `test/benchmark-results-contract-exact.test.ts`) and
`BENCHMARKS.md`.

- **Three views:** end-to-end total impact (empty functions, with and without the package), every function on
  its own, and what makes up one operation.
- **Import and run:** `import { defineSuite } from "@maverickcer/internal-package-contract/benchmark"`; list functions as
  `{ call, input }`. `defineSuite` rejects undocumented entries.
- **Commands:** `run-suite.mjs <suite> [--quick] [--check] [--render] [--only ...] [--typical-only] [--allow-failed]`.
  A run in which a case throws exits 1, names each failed case and writes nothing. `--allow-failed` writes the
  partial results and marks them `metadata.allowFailed: true`.
- **`init`** scaffolds `benchmarks/README.md`, `WRITING-BENCHMARKS.md`, `READING-BENCHMARKS.md`, a working
  `suite.mjs` and the `benchmark` scripts. `BenchmarkGuides` fails a package whose copies differ from
  [`template/benchmarks/`](../template/benchmarks); `sync-benchmark-guides` rewrites them.

## What may fail a pull request

Numbers from different runners are not comparable, so a raw time delta is shown and never judged
([`scripts/benchmark/gates.mjs`](../scripts/benchmark/gates.mjs); `test/benchmark-gates-exact.test.ts`):

1. a function whose **measured growth class differs** from its documented big-O (fitted on the largest sizes,
   with an R² floor);
2. the package's **overhead relative to its own bare baseline** growing past an allowance: 50% for
   millisecond-scale work, 70% for microsecond-scale work. A package tunes the allowance with a `GATES` export
   in `benchmarks/budgets.mjs`.

Gate 2 is paired. The baseline and the package are sampled interleaved (A B, B A, ...), so the
overhead is a per-pair difference with a 95% interval. Growth inside the intervals of the two runs compared is a
note, not a failure (`scripts/benchmark/kit/measure.mjs`; `test/benchmark-measure-exact.test.ts`). The reference
judged is `main`, measured on the same runner in the same job at the typical size. Committed results of `main`
and the last release are judged only on the same CPU model, and reported otherwise. A suite `main` lacks has no
reference and is reported, not judged.

A function whose big-O **cannot be determined** is a warning that says why, in the pull-request comment and in
`BenchmarkComplexity`, never a failure. There is no threshold on a raw time anywhere. Whether a red benchmark
job blocks a merge is the consumer ruleset's decision; no consumer requires `benchmark-pr`.

## Every input of every public function

`BenchmarkCoverage` fails until each public function with several inputs is benchmarked and each of its
parameters or keys is accounted for. It reads the API the branch ships. Each target under
`.repo-contract/api-contract`, at any depth, comes from the `current.*` files `ApiContract` writes, else from
its `baseline.*`. A baseline moves only with a release, so it alone would call a function added on the branch
stale. Each parameter or key is listed in `covers` as `swept`, `sweep:<variable>`, `variant:<name>`,
`fixed: <why>` or `not covered: <why>`. A function with no benchmark is listed under the suite's `notBenchmarked` with its
reason. A name that is not public is stale and fails. See `benchmarks/WRITING-BENCHMARKS.md`.

## The workflows

- [`benchmark-pr.yml`](../.github/workflows/benchmark-pr.yml) (reusable) runs on a pull request from the same
  repository, never a bot's. It builds, runs `npm run benchmark:check` and the benchmarks, and measures `main`'s
  end-to-end pair on the same runner. It renders the summary with the gates and posts or updates the comment.
  It then fails the job if a gate failed (`test/benchmark-workflow.test.ts`). Its token can comment and nothing
  else. The caller lists suites (one `label|directory|history-file` per line), names `budgets-path`, and pins
  the workflow by commit SHA.
- [`benchmark-record.yml`](../.github/workflows/benchmark-record.yml) (reusable): after a merge, it measures the
  merge commit and opens a results pull request naming the merge commit, pull request and package version. No
  test covers this workflow.

## History, summaries and the page

[`scripts/benchmark/`](../scripts/benchmark) turns results into history, a summary and a page:

- **`append-history.mjs <results.json> <history.json> [--commit <sha>] [--pr <n>]`** appends a compact entry.
- **`classify-complexity.mjs`** infers the growth class of a group from its tiers.
- **`complexity-gain.mjs`** finds every group whose class got worse than at the last release and matches it
  against the exception registry. `BenchmarkComplexity` and the pull-request gate both use it.
- **`render-summary.mjs`** renders the pull-request comment: gate results first, then class shifts, then one row
  per function and variable with its big-O and whether that changed.
- **`render-page.mjs`** builds `docs/benchmarks/index.html` on each deploy (never committed): one chart per group,
  every figure also as a table, no script, WCAG 2.2 AA.

A consumer wires them as thin npm scripts:

```json
{
  "scripts": {
    "benchmark:history": "node node_modules/@maverickcer/internal-package-contract/scripts/benchmark/append-history.mjs",
    "benchmark:summary": "node node_modules/@maverickcer/internal-package-contract/scripts/benchmark/render-summary.mjs",
    "benchmark:page": "node node_modules/@maverickcer/internal-package-contract/scripts/benchmark/render-page.mjs"
  }
}
```

A package also defines `docs:benchmarks` (`render-page.mjs` with `--out docs/benchmarks/index.html`, `--readme`
and one `--history "<label>|<file>"` per history file). The contract runs it before the checks whenever the
package defines it. A link check therefore behaves the same on a clean checkout, a laptop and in CI.

**Next:** [Release](release.md).
