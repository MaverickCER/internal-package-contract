---
"@maverickcer/internal-package-contract": minor
---

Two additions to `generate` and the scaffold:

- A `works-with` README region, generated from one catalog of the sibling packages and the package's own
  `"internal-package-contract": { "ecosystem": { "summary", "bridges" } }` block in `package.json`. It lists the
  siblings the package has a bridge for (all of them when it declares none), each with its link, package name and
  import path, and says the package works with them, never that it needs them. `init` scaffolds the markers and the
  block. A malformed block stops `generate`, naming what to fix.
- `CITATION.cff` (Citation File Format 1.2.0), written from `package.json` by `generate` for any package that has the
  file, and kept current by the `GeneratedRegions` check. `init` scaffolds it; delete the file to turn it off. `generate`
  now writes every file through a temporary file and a rename.

The scaffolded `SUPPORT.md` and `RELEASING.md` end with a "Next step" link.
