---
"@maverickcer/internal-package-contract": patch
---

The standards README a package receives in `test/fixtures/standards/` writes each Source URL in angle brackets, so
markdownlint's MD034 passes on it without an exclusion. A test holds every document under `template/` to MD034.
