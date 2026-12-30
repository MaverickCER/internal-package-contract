<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BenchmarkGuides

For a maintainer whose `contract` run reports `BenchmarkGuides` and wants to know what it reads and why it fails.

The package's `benchmarks/WRITING-BENCHMARKS.md` and `READING-BENCHMARKS.md` are the canonical copies in this package's `template/benchmarks/`, each under the managed marker, byte for byte.

## Reads

Those two files under `benchmarks/`, through `scripts/benchmark-guides.mjs --check`.

## Fails when

Fails when either guide is missing or differs. Never warns.

## Passes when

Passes when there is no `benchmarks/` directory.

## Exceptions

None. `npx internal-package-contract sync-benchmark-guides` rewrites both; commit the result.

## Runs where

Runs in the consumer `contract` job, in both git hooks and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks BenchmarkGuides
```

**Next:** [Customizing](../customizing.md).
