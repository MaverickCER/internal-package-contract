<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# CleanCheckout

For a maintainer whose `contract` run reports `CleanCheckout` and wants to know what it reads and why it fails.

The files git tracks type-check on their own, as CI and every consumer will see them.

## Reads

The git index, so staged files count. It is copied to a temporary folder with `node_modules` linked in. There the package's own `typecheck` script, else `check`, runs; through `scripts/check-clean-checkout.mjs` and `scripts/clean-checkout/run.mjs`.

## Fails when

Fails when that type check fails: a file this machine has is ignored or was never added. Never warns.

## Passes when

Passes, saying why, when the package has neither script.

## Exceptions

None. Add the file, or fix the `.gitignore` pattern that hides it.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Limit: the tests are not run there. `GitHygiene` separately fails on an import of an untracked file.

## Run it alone

```sh
npx internal-package-contract --checks CleanCheckout
```

**Next:** [Customizing](../customizing.md).
