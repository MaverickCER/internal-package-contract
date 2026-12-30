<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Prose

For a maintainer whose `contract` run reports `Prose` and wants to know what it reads and why it fails.

No em-dash and no `--` dash substitute in the prose the package writes, no history word in its documents and no legal claim in any of its text.

## Reads

Every tracked Markdown file outside code blocks, code spans and HTML comments. Also the comments in TypeScript and JavaScript files, and full-line comments in YAML and shell files. Code, strings and tool directives (ESLint's `-- reason` syntax among them) are never read as prose.

## Fails when

Fails on any such dash, listing every one by `file:line`. Fails on "no longer", "now", "still" or "before this" in a Markdown document (repo text states what is true of the package, not what changed; the `.changeset/` notes and the ASVS tables are not read for these), and on "certified", "compliant", "guarantees" or "verified by a third party" in any prose read, outside a negation ("not certified") or quotes. Fails when the scan cannot list the tracked files, and when it read 0 files. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

None. Use a period, colon, semicolon, comma or parentheses instead.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Not read: `CHANGELOG.md` and decision records (history), `CODE_OF_CONDUCT.md` (third-party text), declaration files, and anything under `node_modules` or a fixtures directory. Generated files are not read either: `docs/api-report/`, `docs/api/` and `BENCHMARKS.md`. Nor is any file whose first ten lines say "GENERATED FILE", "Machine-generated", "@generated" or "do not edit by hand".

Limit: it judges one punctuation habit, not whether the writing is clear. Sentence length and the rest of the writing rules stay a review concern.

## Run it alone

```sh
npx internal-package-contract --checks Prose
```

**Next:** [Customizing](../customizing.md).
