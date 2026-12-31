<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Accessibility

For a maintainer whose `contract` run reports `Accessibility` and wants to know what it reads and why it fails.

The package's committed docs site has no WCAG 2 AA error.

## Reads

The HTML pages `scripts/accessibility-pages.mjs` resolves under `docs/`. pa11y scans each in a headless Chrome, through `scripts/check-accessibility.mjs`. Chrome comes from `PUPPETEER_EXECUTABLE_PATH` or `CHROME_PATH` when set, else the platform's usual install locations, else a PATH lookup. With none found, the check fetches the pinned Chrome for Testing build (`scripts/chrome/fetch.mjs`) into `node_modules/.cache/internal-package-contract/chrome`: the archive must match the SHA-256 this package recorded, or it is deleted before it is unpacked; on macOS the app's code signature is verified too; the copy is reused while its executable keeps the hash written at install. `IPC_CHROME_FETCH=0` in the env the consumer passes turns the fetch off. It runs when the check runs, never at install: installing this package runs no install script, which a supply-chain scanner flags (SECURITY.md's overrides recipe keeps pa11y on `puppeteer-core`, which downloads nothing).

## Fails when

Fails on any pa11y finding of type `error`. Warns on `warning` findings when there is no error. Drops `notice` findings. Fails when the scan script reports an error other than a missing browser.

## Passes when

None of the conditions above holds.

## Exceptions

None for a finding. Two degradations exist: no Chrome (`Accessibility:no-chrome`) and no built site (`Accessibility:no-site`). Each warns locally. Under `--strict`, the CI default, each fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:Accessibility:<code>`.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It reads `docs/api/` after the writers regenerated it. IPC's own self-contract leaves it out: this repository builds no docs site.

## Limits and examples

Limit: some results are counted but never failed on. Those are results axe marks for manual review, TypeDoc's nested-interactive navigation result, and HTML_CodeSniffer's duplicate-id result on prototype-named ids.

## Run it alone

```sh
npx internal-package-contract --checks Accessibility
```

**Next:** [Customizing](../customizing.md).
