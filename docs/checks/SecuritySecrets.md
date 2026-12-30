<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SecuritySecrets

For a maintainer whose `contract` run reports `SecuritySecrets` and wants to know what it reads and why it fails.

No secret is committed, and none is in what the package publishes, as secretlint finds them.

## Reads

The files git tracks (one that `.gitignore` also names included), the untracked files git does not ignore, and the files `npm publish` would send, `dist/` among them. Lockfiles are left out. The rules are the bundled `config/secretlint.config.json`: secretlint's recommended preset, and the token formats the preset does not know. The package's own `.secretlintrc.*` or `secretlint.config.*` adds to them (`scripts/secret-scan.mjs`).

## Fails when

Fails on every finding, as repo-contract's `securitySecrets` preset does on secretlint's report. Fails when the package's own config leaves out the preset, turns a bundled rule off (`disabled`) or silences its messages (`allowMessageIds`). Fails when the files cannot be listed: outside a git repository, or when `npm pack` fails.

## Passes when

None of the conditions above holds.

## Exceptions

A value that is no secret goes into its rule's `allows` option in the package's own config, or under a `secretlint-disable` comment, which `Suppressions` reads back.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

It finds a secret by its format. A password, or a random token with no fixed prefix, has none, so it is not found; neither is a secret in an earlier commit.

## Run it alone

```sh
npx internal-package-contract --checks SecuritySecrets
```

**Next:** [Customizing](../customizing.md).
