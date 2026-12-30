---
"@maverickcer/internal-package-contract": minor
---

`DocComments` and `documentation.json` cover a namespace re-export, `export * as name from "..."`. API Extractor gives
one no release tag and an empty comment, so the namespace reads its summary from the `/** ... */` directly above its
`export * as` line. Each public or beta member
is listed under it and checked as an export named `name.member`, with every rule a top-level export has.

To move: give each member of an `export * as` namespace a summary, and each function its `@param`, `@returns` and a
fenced `@example`. Then run `npm run contract -- --checks DocComments`. `legalSurface` in `docs/surface.json` can name a
member as `name.member`.
