<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Commits

For a maintainer whose `contract` run reports `Commits` and wants to know what it reads and why it fails.

Every commit since `origin/main` is a Conventional Commit.

## Reads

`origin/main..HEAD` through commitlint (repo-contract's `commitlint` preset). The config is the package's own when one exists, else the bundled `config/commitlint.config.mjs`, which extends `@commitlint/config-conventional`.

## Fails when

Fails as the preset does: one or more non-conforming commits in the range. Never warns on its own.

## Passes when

None of the conditions above holds.

## Exceptions

None for a bad message; reword it (`git rebase -i origin/main`) or squash-merge. Two degradations exist. `Commits:no-base`: `origin/main` cannot be resolved (a fresh clone, a shallow CI checkout). `Commits:pre-adoption`: at least PRE_ADOPTION_THRESHOLD commits in the range fail, whatever else the range holds. That reads as history older than the standard. Each warns locally. Under `--strict`, the CI default, each fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:Commits:<code>`.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks Commits
```

**Next:** [Customizing](../customizing.md).
