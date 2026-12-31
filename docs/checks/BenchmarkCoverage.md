<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BenchmarkCoverage

For a maintainer whose `contract` run reports `BenchmarkCoverage` and wants to know what it reads and why it fails.

Every public function with several inputs is benchmarked across all of them.

## Reads

The API the branch ships, which lists the public functions and their signatures. Each target under `.repo-contract/api-contract/`, at any depth, comes from the `current.*` files ApiContract writes on every run. A target with no `current.*` falls back to its committed `baseline.*`. So it runs after `ApiContract`. Then each suite's own `suite.mjs`, which imports the built package and says what each benchmark swept, varied, held fixed or left out, and why. Committed results lag a suite edited since, so a suite's `results.json` (`analysis.coverage`) is read only for a suite folder with no `suite.mjs`. Both through `scripts/check-benchmark-coverage.mjs` and `scripts/benchmark/coverage/scan.mjs`. Nothing is measured.

## Fails when

Fails on a function, or one of its inputs, that no benchmark accounts for. Fails on any `suite.mjs` that cannot be loaded, such as one `defineSuite` refuses, with or without an API target; its results never stand in for it. Fails when a suite read from its results has results that predate `analysis.coverage`; `benchmark --render` rewrites them without measuring. Never warns. Otherwise passes with no API target: there are no public functions to cover.

## Passes when

None of the conditions above holds.

## Exceptions

None in a registry. A function is listed under the suite's `notBenchmarked` with the reason.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out.

## Run it alone

```sh
npx internal-package-contract --checks BenchmarkCoverage
```

**Next:** [Customizing](../customizing.md).
