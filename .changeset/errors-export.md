---
"@maverickcer/internal-package-contract": minor
---

`@maverickcer/internal-package-contract/errors` exports `IPC_ERRORS`, the catalog of every error code the package
raises, with its types. A package that handles one of those errors matches the code and reads the fix from it. The
pages in `docs/errors/` are written from the same catalog.
