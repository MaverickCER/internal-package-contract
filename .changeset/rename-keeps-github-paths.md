---
"@maverickcer/internal-package-contract": patch
---

`upgrade` leaves a quoted path into the repository's `.github/` folder alone, such as
"internal-package-contract/.github/workflows/contract.yml": it names a file in the GitHub repository, not an import,
so it keeps the repository's name instead of gaining the npm scope.
