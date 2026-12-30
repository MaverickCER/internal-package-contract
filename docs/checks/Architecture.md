<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Architecture

For a maintainer whose `contract` run reports `Architecture` and wants to know what it reads and why it fails.

The module dependency graph obeys dependency-cruiser's rules.

## Reads

`src/`, which IPC's own self-contract retargets at `checks/`, `scripts/` and `bin/`. The config is the package's own `.dependency-cruiser.{js,cjs,mjs,json,jsonc}` when one exists, else the bundled `config/dependency-cruiser.cjs`. It is chosen when the contract is assembled, not per run.

## Fails when

Fails on any violation whose rule severity is `error`. Fails when dependency-cruiser printed no JSON; an absent `src/` looks like this. Fails when it read 0 modules. Warns on `warn` and `info` violations when there is no error.

## Passes when

None of the conditions above holds.

## Exceptions

None in a registry. A rule is relaxed in the package's own dependency-cruiser config.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks Architecture
```

**Next:** [Customizing](../customizing.md).
