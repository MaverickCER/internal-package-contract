---
"@maverickcer/internal-package-contract": minor
---

Landing page and API site.

- `site`: the install block shows a plain registry `npm install` line and its `pnpm add` form as install tabs (the WAI-ARIA Authoring Practices tabs pattern: arrow keys, Home and End,
  roving tabindex, `aria-selected`, `aria-controls`). Every command is visible without script. Other first commands
  render as before.
- `site`: the landing page carries a schema.org `SoftwareSourceCode` JSON-LD data block built from `docs/site.json`
  and `package.json`. `docs/site.json` accepts an optional `programmingLanguage`. The page's Content-Security-Policy
  is unchanged.
- `site`: `siteUrl` must end in a slash, and a missing `siteUrl`, `repoUrl`, `title` or `description` says what to set.
  To move: run `npx internal-package-contract site` and commit the regenerated `docs/`.
- TypeDoc: the new `@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks` plugin gives every API page a `main`
  landmark, skip links, heading levels that do not skip and a banner naming the package version. It is in the bundled
  `plugin` list, and the bundled configuration sets `includeVersion`. `TypeDocConfig` fails a `plugin` list that
  leaves it out. To move: add `@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks` to your own `plugin` list and
  set `"includeVersion": true`.
