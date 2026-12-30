<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DeadCode

For a maintainer whose `contract` run reports `DeadCode` and wants to know what it reads and why it fails.

No unused file, export or dependency, as knip sees them.

## Reads

The package through repo-contract's `deadCode` preset (knip). The config is the package's own `knip.{json,jsonc,ts,js}`, `knip.config.{ts,js}` or `.kniprc.json` when one exists. Else it is the bundled `config/knip.json`: `src/index.ts` and common entry patterns, with `examples/` and `dist/` ignored.

## Fails when

Fails and warns exactly as the preset does; this file only chooses the config.

## Passes when

None of the conditions above holds.

## Exceptions

None in a registry. A devDependency knip cannot see in use is passed as `exemptUnusedDevDependencies`, or listed in the package's own knip config.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks DeadCode
```

**Next:** [Customizing](../customizing.md).
