<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# ReadmeStructure

For a maintainer whose `contract` run reports `ReadmeStructure` and wants to know what it reads and why it fails.

A published package's README answers the same questions, in the same order, as every other package's. A developer can then decide whether to adopt it.

## Reads

Package.json and README.md, through `scripts/check-readme.mjs` and `scripts/readme/validate.mjs`: the section layout, the trust badges and the length limit.

## Fails when

Fails when README.md is missing, breaks the layout, lacks a badge, or is too long. Fails when the first sentence of the npm `description` or of the README's bold lead is over 25 words. Never warns.

## Passes when

Passes for a private package, which has no adopters to convert.

## Exceptions

None.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package is private.

## Run it alone

```sh
npx internal-package-contract --checks ReadmeStructure
```

**Next:** [Customizing](../customizing.md).
