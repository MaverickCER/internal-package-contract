<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BenchmarkComplexity

For a maintainer whose `contract` run reports `BenchmarkComplexity` and wants to know what it reads and why it fails.

No benchmark group grew to a worse growth class than it had at the last release without a person accepting it.

## Reads

The committed `benchmarks/<suite>/results.json` of the working tree and of the last release tag, through `scripts/check-benchmark-complexity.mjs` and `scripts/benchmark/complexity-scan.mjs`. When a group got worse, also `.repo-contract/exceptions/benchmark-complexity.json`.

## Fails when

Fails when a group's fitted class increased and no complete, unexpired record accepts that class for that group. Fails when the registry cannot be loaded. Warns when a group's class could not be determined, since that group is not checked.

## Passes when

Passes with no committed results, or with no release tag to compare with.

## Exceptions

A record with id `benchmark-complexity:<suite>:<group>:<class>`, the fields `suite`, `group` and `to`, and the version 2 fields. The failing rationale names the exact id to add.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: its benchmark results are not committed.

## Limits and examples

Example record:

```json
{
  "exceptions": [
    {
      "id": "benchmark-complexity:performance-runtime:fn:parse:quadratic",
      "version": 2,
      "justification": "Parsing now compares every pair of declarations to report duplicates.",
      "suite": "performance-runtime",
      "group": "fn:parse",
      "to": "quadratic",
      "ruleBroken": "Parsing scales linearly with the number of declarations.",
      "attempted": "A hash-based duplicate check was prototyped and kept ordering bugs.",
      "constraint": "Declaration ordering must be preserved for the generated manifest.",
      "whyPreferable": "Real inputs stay small, where the pairwise check costs microseconds.",
      "residualRisk": "A generated schema with thousands of declarations would parse visibly slower.",
      "revisitWhen": "A large input is reported, or the ordering requirement changes.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks BenchmarkComplexity
```

**Next:** [Customizing](../customizing.md).
