<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Typecheck

For a maintainer whose `contract` run reports `Typecheck` and wants to know what it reads and why it fails.

The `Typecheck` rule of `repo-contract`'s presets, which this standard schedules.

## Reads

`tsc --noEmit -p tsconfig.json`.

## Fails when

Fails on any type error.

## Passes when

None of the conditions above holds.

## Exceptions

None recorded in this standard.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Run it alone

```sh
npx internal-package-contract --checks Typecheck
```

**Next:** [Customizing](../customizing.md).
