<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SecurityDevDeps

For a maintainer whose `contract` run reports `SecurityDevDeps` and wants to know what it reads and why it fails.

The development and CI tooling carries no critical advisory, and every lower one is visible.

## Reads

`npm audit --json` for the whole tree and `npm audit --omit=dev --json`, through `scripts/audit-dev-deps.mjs`. An advisory present in the first and absent from the second is reachable only through development dependencies. That tooling runs in CI with repository credentials, so it is not left to Dependabot alone.

## Fails when

Fails on a `critical` development-only advisory. Any other one passes while it is inside the remediation time frame SECURITY.md gives its severity (REMEDIATION_DAYS), counted from the day this check first saw it, and fails after. Every one is listed with its due day. Fails when either audit could not run, print JSON or check anything, such as when the registry cannot be reached. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

None recorded in this standard.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Writes: DEV_ADVISORIES_PATH, the day each advisory was first seen. Commit it, so CI counts from the same day. An entry may carry a `reviewed` record, written by hand: the advisory ids and copies npm audit reported, why the advisory stays and what sends it back for review (AdvisoryReview). The check keeps it, lists its reason, and fails when npm audit reports an advisory or a copy the review does not name. A review never extends the frame. Exceptions: none in a registry. Update the dependency, or pin a fixed version with an `overrides` entry.

## Run it alone

```sh
npx internal-package-contract --checks SecurityDevDeps
```

**Next:** [Customizing](../customizing.md).
