<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# ScorecardWorkflow

For a maintainer whose `contract` run reports `ScorecardWorkflow` and wants to know what it reads and why it fails.

A workflow publishes the package's OpenSSF Scorecard result, which the README badge reads live.

## Reads

Package.json and every `.github/workflows/*.yml`, through `scripts/check-scorecard-workflow.mjs` and `scripts/scorecard/validate.mjs`.

## Fails when

Fails when no workflow runs `ossf/scorecard-action`. Fails when the one that does cannot publish its result. Never warns.

## Passes when

Passes for a private package, which publishes nothing.

## Exceptions

None. `internal-package-contract init` scaffolds the workflow; `sync` restores it.

## Runs where

Runs in the consumer `contract` job, in both git hooks and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks ScorecardWorkflow
```

**Next:** [Customizing](../customizing.md).
