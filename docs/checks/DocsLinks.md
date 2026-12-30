<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DocsLinks

For a maintainer whose `contract` run reports `DocsLinks` and wants to know what it reads and why it fails.

No local link in the docs is broken, and every external one was reachable or is accepted.

## Reads

The relative-link graph from `README.md`, in Markdown mode, and the site under `docs/`, in HTML mode, `docs/api/` included once generated. Those are two linkinator crawls run by `scripts/check-docs-links.mjs`. Each crawl runs only when its start file exists.

## Fails when

Fails on a local link linkinator reports broken that does not exist on disk as a file or directory. A bare directory link is fine: git hosts render it. Fails when linkinator could not run or printed no JSON.

## Passes when

Passes with neither `README.md` nor `docs/index.html`.

## Exceptions

None for a local link. Each other unreachable external link is a degradation `DocsLinks:<url>`. It warns locally. Under `--strict`, the CI default, it fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:DocsLinks:<url>`, one per URL.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Own repository: a link to the package's own GitHub repository (package.json `repository`) or its Pages site is checked against the local tree, not requested (`scripts/docs-links-own.mjs`). A `blob` or `raw` link must name a file `git ls-files` lists, letter case exact; a `tree` link a folder holding one; a `#L<n>` anchor a line the file has; a Pages link a page in the built site under `docs/`. The ref in the link is not checked. A broken one fails as a local link, with what to do. A request would fail while the repository is private or before its default branch holds the files (every first release), and would pass a link to a file renamed since.

Own repository, not in the tree: a link to the repository's releases, a workflow badge or the repository root is requested, and so is a Pages file git ignores and the built site lacks (badge data CI writes after the check). When it does not answer, the result is "not verified", code `own-repository`, naming each URL, with no record per URL; in a release run it fails. The trade-off: a private or first-release repository answers no one, so failing there would block every such run on a link that may well be right, and a record per URL would accept it for good; leaving it not verified until the release run checks it again catches a link that is truly dead before anything is published, at the cost of a pre-release run that passes with it unchecked.

Not verified: an external link that answered HTTP 429 was rate limited, which says nothing about whether the page exists. With no other unreachable link, the result is "not verified", code `rate-limited`, naming each URL; the summary counts it on its own and it does not fail the run. In a release run (`IPC_RELEASE=1` in the env the consumer passes) a rate-limited link fails, so nothing is published on a link nobody checked.

Requests: a document is untrusted input, so linkinator requests only its own local server and https URLs on the default port of a public domain name, redirect targets included (`scripts/docs-links-args.mjs`). Every other URL is not requested; the result names each one, and it is not counted as checked.

## Run it alone

```sh
npx internal-package-contract --checks DocsLinks
```

**Next:** [Customizing](../customizing.md).
