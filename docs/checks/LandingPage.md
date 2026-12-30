<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# LandingPage

For a maintainer whose `contract` run reports `LandingPage` and wants to know what it reads and why it fails.

The committed landing page is what `docs/site.json` generates, and that content meets the bar.

## Reads

`docs/site.json`, and the committed `docs/index.html`, `brief.html`, `styles.css` and `script.js`. `scripts/check-landing-page.mjs` runs `site --check` in-process; `scripts/site/validate.mjs` judges the content.

## Fails when

Fails when the content fails validation, among it a `description` or `hero.heading` whose first sentence is over 25 words. Fails when a generated file differs from what the content produces now. Never warns.

## Passes when

Passes with no `docs/site.json`.

## Exceptions

None. Run `internal-package-contract site` and commit the result.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package is private and has no site content.

## Run it alone

```sh
npx internal-package-contract --checks LandingPage
```

**Next:** [Customizing](../customizing.md).
