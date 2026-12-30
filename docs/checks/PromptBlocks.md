<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# PromptBlocks

For a maintainer whose `contract` run reports `PromptBlocks` and wants to know what it reads and why it fails.

No document still carries a question the scaffold left for its author.

## Reads

Every `<!-- ipc:prompt: ... -->` in the package's documents and decision records, and every `TODO:` value in `docs/surface.json`. Through `scripts/check-prompt-blocks.mjs` and `scripts/prompts/scan.mjs`. Also `IPC_RELEASE` from the environment.

## Outcome

Warns on an unanswered prompt during development: a question is normal on day one. Fails on one when `IPC_RELEASE=1`, which the shared release workflow sets before it runs `--checks PromptBlocks`. Judges that a prompt is gone, never whether the answer is good.

## Passes when

None of the conditions above holds.

## Exceptions

None. Replace the whole comment with the answer.

## Runs where

Runs in the consumer `contract` job and in both git hooks. The shared release workflow runs it again. IPC's own self-contract leaves it out: this package has no scaffold prompts.

## Run it alone

```sh
npx internal-package-contract --checks PromptBlocks
```

**Next:** [Customizing](../customizing.md).
