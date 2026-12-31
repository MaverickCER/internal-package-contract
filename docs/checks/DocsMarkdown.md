<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DocsMarkdown

For a maintainer whose `contract` run reports `DocsMarkdown` and wants to know what it reads and why it fails.

The root and `docs/` Markdown passes markdownlint.

## Reads

`*.md` and every `.md` under `docs/` through markdownlint-cli2. The config is the package's own `.markdownlint-cli2.*` or `.markdownlint.*` when one exists; that config then owns the globs. Else it is the bundled `config/markdownlint.jsonc`. The globs are explicit because an unscoped run walks `node_modules` into an out-of-memory crash.

## Fails when

Fails on any finding, read from markdownlint-cli2's exit code and printed output. Never warns.

## Passes when

Passes when the globs match nothing.

## Exceptions

None in a registry. A rule is relaxed in the package's own markdownlint config. An inline `markdownlint-disable` is read back by `Suppressions`.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks DocsMarkdown
```

**Next:** [Customizing](../customizing.md).
