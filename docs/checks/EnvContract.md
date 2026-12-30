<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# EnvContract

For a maintainer whose `contract` run reports `EnvContract` and wants to know what it reads and why it fails.

The environment variables and secrets the package depends on are documented and current.

## Reads

`ci/env.schema.ts` and the files `internal-package-contract env` generates from it, through `scripts/check-env-contract.mjs` and `scripts/env/run.mjs`. The schema is read, never executed.

## Fails when

Fails on a generated file that is stale: it no longer says what the schema does, and `internal-package-contract env` regenerates it. Warns on a missing owner or expiry, and on a credential that is expiring or expired. Those depend on the calendar, so they never fail a run on their own. Warns on a schema that cannot be read.

## Passes when

Passes with no `ci/env.schema.ts`: none is required.

## Exceptions

None. Regenerate the stale file.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks EnvContract
```

**Next:** [Customizing](../customizing.md).
