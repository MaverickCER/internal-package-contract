<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Coverage

For a maintainer whose `contract` run reports `Coverage` and wants to know what it reads and why it fails.

The package-wide test coverage holds the standard's thresholds.

## Reads

`coverage/coverage-summary.json`, which `Tests` wrote, and `Tests`' exit code from the run's evidence. It runs no tests itself (`run` is a no-op) and declares `dependsOn: ["Tests"]`.

## Fails when

Fails when lines, statements, functions or branches is below COVERAGE_THRESHOLDS (80% each). Fails when the summary is missing although `Tests` passed, or has no `total`. Fails when nothing was instrumented: no source under `src/` yet. Warns, not evaluated, when `Tests` failed: that is already red. Warns, not evaluated, under `--scope affected`: a run of only the affected test files says nothing about the package.

## Passes when

None of the conditions above holds.

## Exceptions

None. The threshold is the standard's, not the package's vitest config.

## Runs where

Runs in the consumer `contract` job and in IPC's own self-contract. The pre-commit hook runs it narrowed, where it warns; the pre-push hook skips it by name.

## Run it alone

```sh
npx internal-package-contract --checks Coverage
```

**Next:** [Customizing](../customizing.md).
