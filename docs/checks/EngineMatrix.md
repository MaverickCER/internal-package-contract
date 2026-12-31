<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# EngineMatrix

For a maintainer whose `contract` run reports `EngineMatrix` and wants to know what it reads and why it fails.

A workflow tests exactly the minimum Node.js that `engines.node` promises.

## Reads

Package.json and every `.github/workflows/*.yml`, through `scripts/check-engines.mjs` and `scripts/engines/validate.mjs`.

## Fails when

Fails when a published package declares no `engines.node`. Fails when it declares a range no exact minimum can be read from, such as one with no lower bound. Fails when no workflow runs on exactly the declared minimum: `>=22.12.0` needs 22.12.0, and a line such as `22.x`, which runs the newest 22, does not count. The template's node-floor job counts, because it reads the minimum from engines.node and sets up that version. Never warns.

## Passes when

Passes for a private package, which makes no promise.

## Exceptions

None. Keep the template's node-floor job, or set the exact minimum as a test job's `node-version`.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package is private.

## Run it alone

```sh
npx internal-package-contract --checks EngineMatrix
```

**Next:** [Customizing](../customizing.md).
