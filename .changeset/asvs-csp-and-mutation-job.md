---
"@maverickcer/internal-package-contract": patch
---

ASVS map: row 3.4.3 says the generated pages are published to GitHub Pages, which sends no custom response headers, so
the Content-Security-Policy stays in the meta tag. Row 15.2.5 records that this repository's CI runs `Mutation` in its
own job with no secret and read-only permissions, and that its release proof requires that job to have passed.
