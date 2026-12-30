<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# PackedConsumer

For a maintainer whose `contract` run reports `PackedConsumer` and wants to know what it reads and why it fails.

The tarball npm would publish installs into an empty project, and every entry point imports.

## Reads

The tarball packed from the working directory with install scripts off, installed under the temporary directory. Each entry of the export map is imported the way a consumer would, and `require`d where CommonJS is promised. Every file package.json promises is checked against the tarball. All through `scripts/check-packed-consumer.mjs` and `scripts/packed-consumer/plan.mjs`. Source tests cannot show this: they run the source, not what npm ships.

## Fails when

Fails on an entry that does not import, and on a promised file the tarball lacks. An entry that fails only because a declared peer dependency is absent is listed as skipped, not failed. Never warns on a finding.

## Passes when

Passes for a private package, and for a package with no entry point.

## Exceptions

None for a finding. One degradation, `PackedConsumer:install`: the install itself could not run (no network, an unreachable registry). It warns locally. Under `--strict`, the CI default, it fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:PackedConsumer:install`.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It runs after `Tests`, so two packs never race. The shared release workflow runs the script again on the tarball it is about to publish. IPC's own self-contract leaves it out: this package is never packed for npm.

## Run it alone

```sh
npx internal-package-contract --checks PackedConsumer
```

**Next:** [Customizing](../customizing.md).
