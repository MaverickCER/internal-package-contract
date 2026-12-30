<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# LockfileAgreement

For a maintainer whose `contract` run reports `LockfileAgreement` and wants to know what it reads and why it fails.

The lockfile records every dependency `package.json` declares, with the same spec.

## Reads

Package.json, the package.json of each workspace package the root declares, and package-lock.json, through `scripts/check-lockfile-agreement.mjs`. The rule is `scripts/lockfile-agreement.mjs`: npm copies `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` into the lockfile's entry for each package (`packages[""]` for the root, `packages["<folder>"]` for a workspace package), so each field must match in both directions.

## Fails when

Fails on a dependency only package.json declares, one only the lockfile records, a spec that differs, a workspace package with no lockfile entry, a lockfile with no `packages` map, and a file it cannot read or parse. Each message names the file, the field, the name and both specs. Never warns.

## Passes when

Passes when there is no package-lock.json.

## Exceptions

None. Run `npm install` and commit package-lock.json.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

A repository check: a workspace run executes it once, at the root, for every workspace package.

## Run it alone

```sh
npx internal-package-contract --checks LockfileAgreement
```

**Next:** [Customizing](../customizing.md).
