<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# GitHooks

For a maintainer whose `contract` run reports `GitHooks` and wants to know what it reads and why it fails.

Git in this clone uses the bundled hooks, so a commit and a push run the contract before CI does.

## Reads

Whether the working directory is a repository, `core.hooksPath`, `contract-queue.hooksPath` (where the machine queue's link hands each hook), and the real location of the bundled `hooks/` directory, through `scripts/check-git-hooks.mjs` and `scripts/git-hooks.mjs`.

## Outcome

Warns when the hooks are not installed: a convenience lost, not a defect in the package, and CI is the gate. Fails when `contract-queue.hooksPath` is set but names a folder that does not exist, or one that is not the bundled `hooks/`: a configured gate that cannot run, so a commit goes through unchecked.

## Passes when

Passes under CI without looking, and outside a git repository.

## Exceptions

None needed. `npx internal-package-contract install-hooks` sets `core.hooksPath` once per clone. Nothing installs hooks from an install script, which a supply-chain policy would have to trust.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks GitHooks
```

**Next:** [Customizing](../customizing.md).
