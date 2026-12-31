<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# PinConsistency

For a maintainer whose `contract` run reports `PinConsistency` and wants to know what it reads and why it fails.

The three pins of this package in a consumer name one revision.

## Reads

The `devDependency` ref in package.json, and the commit package-lock.json resolved it to. Also the commit SHA of every reusable workflow under `.github/workflows/*.yml` that calls this repository. Through `scripts/check-pin-consistency.mjs` and `scripts/pin-consistency.mjs`.

## Fails when

Fails on any disagreement: the repository would run one revision's checks and another revision's release. Never warns.

## Passes when

Passes when the repository does not depend on this package.

## Exceptions

None. `internal-package-contract upgrade <tag>` re-pins all three; nothing here rewrites a pin.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this repository is the pinned package, not a consumer.

## Limits and examples

Limit: it does not check that the commit is reachable from this repository's default branch. That needs the network (`scripts/pin-audit.mjs`, run by hand).

## Run it alone

```sh
npx internal-package-contract --checks PinConsistency
```

**Next:** [Customizing](../customizing.md).
