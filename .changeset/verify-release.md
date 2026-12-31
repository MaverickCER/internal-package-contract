---
"@maverickcer/internal-package-contract": minor
---

`internal-package-contract verify-release` downloads the version the npm registry serves and compares each file with the same file at the release tag. It exits 1 and names a file that differs or that the tag lacks outside a built folder (`dist/` unless `--built <folder>` says otherwise), and 2 when the registry or the tag cannot be read.
