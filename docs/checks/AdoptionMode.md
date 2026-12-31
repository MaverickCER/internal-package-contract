<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# AdoptionMode

For a maintainer whose `contract` run reports `AdoptionMode` and wants to know what it reads and why it fails.

Whether the package is still adopting the standard, and whether that period is over.

## Reads

`.repo-contract/adoption.json`, through `scripts/check-adoption-mode.mjs` and `scripts/adoption/mode.mjs`. While the file is active, the run loop lets only promoted checks fail the run. Every other check still reports its errors.

## Outcome

Warns while adoption is active, naming the end date and the checks that already enforce. Fails once the end date has passed, so adoption cannot become permanent. Fails when the file is invalid.

## Passes when

Passes when there is no file.

## Exceptions

None. `internal-package-contract promote <Check>` enforces one check; `promote --all` ends the mode.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package is not adopting its own standard.

## Run it alone

```sh
npx internal-package-contract --checks AdoptionMode
```

**Next:** [Customizing](../customizing.md).
