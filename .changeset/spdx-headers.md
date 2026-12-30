---
"@maverickcer/internal-package-contract": patch
---

Every shipped source file starts with `SPDX-License-Identifier` and `SPDX-FileCopyrightText` comments, after the
shebang where there is one. `REUSE.toml` gives the license and holder of the files that cannot hold a comment.
`test/spdx-headers.test.ts` fails with the files to fix. The README names the changelog format (Changesets, not
Keep a Changelog) and the commit format `Commits` enforces (Conventional Commits 1.0).
