<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BranchProtection

For a maintainer whose `contract` run reports `BranchProtection` and wants to know what it reads and why it fails.

A merge into the default branch of `origin`'s repository needs a green `contract` job. Where the package's CI has a `required` job, the merge needs that green too.

## Reads

The repository's active GitHub rulesets through the `gh` CLI, by way of `scripts/check-branch-protection.mjs`. Locally that is a person's `gh auth login`; in Actions it is `GH_TOKEN` or `GITHUB_TOKEN`. Also the workflows under `.github/workflows`, for one that defines both a `contract` and a `required` job (the aggregate the scaffolded `contract.yml` has).

## Fails when

Fails when the default branch lacks deletion protection, force-push protection, or a pull-request rule. Fails when it lacks a required-status-checks rule, or that rule lacks the `contract` context. Fails when such a workflow exists and the rule lacks the `required` context. Fails when that rule is not strict (the branch must be up to date before it merges). Fails when review threads need not be resolved. Fails when there is no CODEOWNERS file in the root, `.github/` or `docs/`. Never warns on a finding.

## Passes when

None of the conditions above holds.

## Exceptions

None for a finding; `internal-package-contract init --github` writes the ruleset. One degradation, `BranchProtection:gh-unavailable`: `gh` missing or signed out, an `origin` that is not a GitHub URL, or a failed API call. It warns locally. Under `--strict`, the CI default, it fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:BranchProtection:gh-unavailable`.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Limit: a ruleset whose details cannot be read is skipped. The branch then reads as unprotected rather than as a degradation.

## Run it alone

```sh
npx internal-package-contract --checks BranchProtection
```

**Next:** [Customizing](../customizing.md).
