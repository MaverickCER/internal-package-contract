<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# GeneratedRegions

For a maintainer whose `contract` run reports `GeneratedRegions` and wants to know what it reads and why it fails.

Every generated region in the package's documents matches what its sources produce.

## Reads

The documents that carry `<!-- ipc:begin name -->` ... `<!-- ipc:end name -->` markers, and the `package.json` and `docs/surface.json` they are generated from. `scripts/check-generated-regions.mjs` runs `generate --check` in-process.

## Fails when

Fails when a region is stale, or when its markers are malformed. Fails when a region's source is missing or disagrees with what the package exports. Never warns.

## Passes when

Passes when no document marks a region.

## Exceptions

None. Run `internal-package-contract generate` and commit the result.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract runs it too, on the `supported-versions` region in its README.

## Run it alone

```sh
npx internal-package-contract --checks GeneratedRegions
```

**Next:** [Customizing](../customizing.md).
