---
"@maverickcer/internal-package-contract": patch
---

Known dependency advisories in this release:

- This repository's own tree: none of the alerts GitHub has open for it (read on 2026-12-30).
- What a package gets when it installs this release with the TypeDoc peers: 16 findings at 10 locked entries, measured on
  2026-12-26 with the OSV peer-floors check: minimatch 10.2.6 under Stryker, glob and TypeDoc (6); qs 6.15.1 (4); semver
  7.7.4 under API Extractor and `@rushstack/node-core-library` (2); minimatch 9.0.9 under `@ts-morph/common` (2); katex
  0.16.47 (1); glob 13.0.7 through linkinator (1). GHSA-ph72-6qx5-m2gq, published on 2026-12-30,
  adds one on that glob copy. npm reads overrides only from the installing package, so this
  repository's own do not reach a consumer. SECURITY.md, "Advisories in development tools", gives the overrides that
  clear them.
