<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Lint

For a maintainer whose `contract` run reports `Lint` and wants to know what it reads and why it fails.

The `Lint` rule of `repo-contract`'s presets, which this standard schedules.

## Reads

`eslint . --format json`.

## Fails when

Fails on any ESLint error. Warnings warn.

## Passes when

None of the conditions above holds.

## Exceptions

None recorded in this standard.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Run it alone

```sh
npx internal-package-contract --checks Lint
```

**Next:** [Customizing](../customizing.md).
