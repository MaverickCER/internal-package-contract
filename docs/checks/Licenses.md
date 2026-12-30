<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Licenses

For a maintainer whose `contract` run reports `Licenses` and wants to know what it reads and why it fails.

Every production dependency carries a license the package's policy approves.

## Reads

`package-lock.json` (lockfile v2 or v3) for the installed packages and whether only development needs each, then each installed package's own `package.json` for its license, through `scripts/licenses.mjs`. The policy is the package's `.licensee.json` (licensee 13's format: `licenses.spdx`, `licenses.blueOak`, `licenses.osi`, `packages`, `corrections`, `ignore`), or OSI approval alone when there is none, as `licensee --osi` judges. The verdicts are licensee 13's rules on licensee's own data packages (SPDX parsing and matching, the OSI list, the Blue Oak Council ratings and the crowdsourced corrections), without licensee's npm toolchain.

## Fails when

Fails when a production dependency's license is missing, is not an SPDX expression, or is not approved; when `.licensee.json` is not JSON or is not a configuration licensee accepts; and when there is no v2 or v3 `package-lock.json`. Each message names the package, its version and its license, and what to change. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

None. Approve a license or a package version in `.licensee.json`, or replace the dependency.

## Runs where

Runs in the consumer `contract` job, in both git hooks and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks Licenses
```

**Next:** [Customizing](../customizing.md).
