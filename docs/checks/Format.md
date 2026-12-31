<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Format

For a maintainer whose `contract` run reports `Format` and wants to know what it reads and why it fails.

The `Format` rule of `repo-contract`'s presets, which this standard schedules.

## Reads

`prettier --check .`.

## Fails when

Fails on any unformatted file.

## Passes when

None of the conditions above holds.

## Exceptions

None recorded in this standard.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Run it alone

```sh
npx internal-package-contract --checks Format
```

**Next:** [Customizing](../customizing.md).
