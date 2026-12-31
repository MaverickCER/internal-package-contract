<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# TypeResolution

For a maintainer whose `contract` run reports `TypeResolution` and wants to know what it reads and why it fails.

The published types resolve under every module resolution a consumer may use.

## Reads

A tarball `scripts/run-attw.mjs` packs with `--ignore-scripts`; that script runs `@arethetypeswrong/cli`. attw's JSON goes to `reports/arethetypeswrong.json`, because it truncates on a pipe once a package has several entry points.

## Fails when

Fails when the report is missing or unreadable. Otherwise the verdict is repo-contract's own `arethetypeswrong` preset's, once `node10` problems are removed. `node10` is dropped because a package with modern `exports` does not serve that resolver.

## Passes when

None of the conditions above holds.

## Exceptions

None.

## Runs where

Runs in the consumer `contract` job and in both git hooks, after `Tests`, so two packs never race. IPC's own self-contract leaves it out: this package is never packed for npm.

## Run it alone

```sh
npx internal-package-contract --checks TypeResolution
```

**Next:** [Customizing](../customizing.md).
