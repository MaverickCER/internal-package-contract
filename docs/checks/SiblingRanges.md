<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SiblingRanges

For a maintainer whose `contract` run reports `SiblingRanges` and wants to know what it reads and why it fails.

Every range package.json declares on a sibling package admits that sibling's latest published version. By default the siblings are every `@maverickcer/` package, repo-contract, data-cap and internal-package-contract. A range that leaves out the latest version makes a consumer that already has it install a second, older copy, and this package then runs against that one.

## Reads

Package.json (`dependencies`, `peerDependencies`, `optionalDependencies` and `devDependencies`), and, for each sibling named there, the registry's dist-tags (`<registry>/-/package/<name>/dist-tags`). Each name is one request through the network guard (`scripts/network-guard.mjs`). No .npmrc and no npm configuration is read. A git or file dependency is left to `PinConsistency`.

## Fails when

Fails, in every mode, on a range that excludes the latest version, and names the range to write. Fails on a range in a form other than `^x.y.z`, `~x.y.z` or `x.y.z`, on a sibling the registry has no latest version for, on a package.json that is not JSON, and on a `registry` option that is not an https URL.

## Passes when

Passes a package with no sibling dependency, and a directory with no package.json.

## Exceptions

None. Change the range, or wait for the registry to answer.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Not verified: when the registry does not answer for a sibling (no connection, a timeout, a rate limit it does not lift, a server error), the result is "not verified", code `registry-unreachable`, and names the siblings and the fix. The summary counts it on its own and it does not fail the run. In a release run (`IPC_RELEASE=1` in the env the consumer passes, as the managed release workflow's contract step sets it) the same answer fails, so nothing is published on a range nobody checked. A stale range among the answers that did come fails either way.

Cache: each answer is kept for the UTC day in the network checks' day cache (`node_modules/.cache/internal-package-contract/`), with the time it was fetched, and the result says how old the oldest answer it used is. The cache is off in CI and with `IPC_NETWORK_CACHE=off`; a release run neither reads nor writes it.

Options: `siblings` (package names, and `@scope/*` for a whole scope) and `registry` (default `https://registry.npmjs.org`). To change them, replace the check: `checks.SiblingRanges = createSiblingRangesCheck(env, { siblings: ["@acme/*"] })`.

## Run it alone

```sh
npx internal-package-contract --checks SiblingRanges
```

**Next:** [Customizing](../customizing.md).
