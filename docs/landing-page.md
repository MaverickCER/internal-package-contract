# Landing page

For a maintainer who writes a package's landing page content and wants to know what the validator enforces.

A package's landing page is content in `docs/site.json`, rendered by `npx internal-package-contract site` into
`docs/index.html`, `brief.html`, `styles.css` and `script.js`. The validator names every missing or weak field
(hero outcome, problem, model, demo, each promise with its scope, comparison, adoption, `notFor`, manager brief,
resources). `site --check` reports stale output without writing.

`docs/site.json` passes only when:

- every section and its text fields are present: `hero`, `install`, `cta`, `problem`, `model`, `guarantees`,
  `comparison`, `demo`, `adoption`, `resources`, `brief`, `fit` and `footer`;
- the problem's items, the model's flow, the comparison's rows, the adoption steps, the resources and the brief's
  reasons and risks each hold at least one entry;
- `hero.outcome` is one sentence, and `hero.lede` and `hero.support` hold 80 words or fewer together;
- `install.commands` holds at most 3 commands, and the first names the package; when the first is a plain registry
  `npm install` line, the page shows it with its `pnpm add` form as install tabs
  (every command is visible without script; the script adds the keyboard behaviour of the WAI-ARIA Authoring
  Practices tabs pattern);
- `siteUrl` is an https address ending in a slash, because every page's canonical link is built from it, and `title`,
  `description` and `repoUrl` are present; each error says what to set;
- each `guarantees` entry has a `scope` of at least 20 characters that says what it covers and what it does not;
- each sentence of the brief holds 30 words or fewer;
- a package below 1.0.0 has a `maturity` note;
- every URL is https or relative;
- no text is a placeholder (TODO, TBD, FIXME, lorem ipsum).

The landing page's head holds the title, the meta description, the canonical link and a `SoftwareSourceCode`
JSON-LD block (name, description, url, codeRepository, programmingLanguage, license, version) built from `docs/site.json`
and `package.json`; `programmingLanguage` in `docs/site.json` overrides the language read from `package.json`. The block
is a data block, which the browser does not execute, so the page's Content-Security-Policy is unchanged.

The validator lists every problem it finds (`scripts/site/validate.mjs`, `test/site-validate.test.ts`). `LandingPage` fails when the content is invalid
or the committed pages differ from what it produces; `Accessibility` scans the result. What the validator enforces
is mechanical; whether the copy is true stays a human review.

When an export or property has a `@legalConsiderations` or `@tradeoffs` block, the page gains a "Legal
considerations" section and a link to it. It lists each one once, with its blocks as the API baselines record them,
and ends with the notice the API site uses (see
[Legal considerations and trade-offs](legal-surface.md#legal-considerations-and-trade-offs)). A page with no such export is
unchanged.

**Next:** [Customizing](customizing.md).
