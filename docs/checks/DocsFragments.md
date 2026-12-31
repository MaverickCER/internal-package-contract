<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DocsFragments

For a maintainer whose `contract` run reports `DocsFragments` and wants to know what it reads and why it fails.

Every `#fragment` link in the hand-written Markdown names a heading that exists.

## Reads

`*.md` at the root and every `.md` under `docs/`, minus the generated `docs/api-report/`, through `scripts/check-docs-fragments.mjs`. Same-file (`#x`) and cross-file (`file.md#x`) links are both resolved, with headings slugged the way GitHub does. `DocsMarkdown`'s MD051 covers only the same-file form, and `DocsLinks` ignores fragments; this closes that gap.

## Fails when

Fails on any link whose fragment matches no heading or `<a id>` in the target, listing the headings that exist. Fails when the scan itself errors. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

None. Fix the link or the heading.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Limits: only inline `[text](target)` links are parsed, not reference-style ones. A target file that does not exist is skipped here; that is `DocsLinks`' finding.

## Run it alone

```sh
npx internal-package-contract --checks DocsFragments
```

**Next:** [Customizing](../customizing.md).
