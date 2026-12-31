<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BundledDependencies

For a maintainer whose `contract` run reports `BundledDependencies` and wants to know what it reads and why it fails.

Every package that package.json bundles is also declared in `dependencies`.

## Reads

Package.json, through repo-contract's `bundledDependencies` preset. Its reader prints the `bundleDependencies` and `bundledDependencies` fields and the names under `dependencies`. npm publishes an undeclared bundled name into the registry manifest as `"*"`. Socket reports that mismatch as manifest confusion.

## Fails when

Fails on a bundled name missing from `dependencies`, listing each one. Fails on a bundling field that is neither a list of names nor a boolean, and on a package.json that cannot be read. Never warns.

## Passes when

Passes a package that bundles nothing. Passes a private package, whose manifest npm never publishes.

## Exceptions

None. Add each bundled name to `dependencies` at the version that is bundled.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package is private.

## Run it alone

```sh
npx internal-package-contract --checks BundledDependencies
```

**Next:** [Customizing](../customizing.md).
