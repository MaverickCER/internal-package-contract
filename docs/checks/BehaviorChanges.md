<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BehaviorChanges

For a maintainer whose `contract` run reports `BehaviorChanges` and wants to know what it reads and why it fails.

A branch that changes what an existing test expects says so in a changeset. `ApiContract` and `SurfaceContract` see a type, an export or a command that changes. A function that returns something else behind the same type is a breaking change neither can see; the test that expected the old result can.

## Reads

The test files (`*.test.*`, `*.spec.*`) and snapshots (`*.snap`) the branch changed, now and at the commit where it left the base branch (`origin/$GITHUB_BASE_REF`, else `origin/main`), and the changesets it added or edited. An expectation is an `expect(…)` or `assert…(…)` chain, the table of an `.each`, or a snapshot entry (`scripts/behavior-changes.mjs`). A new test, a new title over the same expectations, and a change of layout or comments count as no change. A test that is removed or skipped counts as one.

## Fails when

Fails when an expectation is gone or reads differently and no changeset of the branch has a line that starts: - `Behavior change:`, with what a user sees now. The changesets must then declare a breaking bump: `minor` below 1.0.0, `major` from there on; - `Behavior unchanged:`, with why the tests changed when the package did not.

## Passes when

None of the conditions above holds.

## Exceptions

None. The line in the changeset is the record.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

A clone that does not hold the base branch has nothing to compare: a degradation, `BehaviorChanges:no-base`, which warns locally and fails under `--strict`.

A behavior no test covers is not seen; `Coverage` and `Mutation` keep that part small. An input that changes while the expectation reads the same is not seen either.

## Run it alone

```sh
npx internal-package-contract --checks BehaviorChanges
```

**Next:** [Customizing](../customizing.md).
