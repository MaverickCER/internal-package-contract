---
"@maverickcer/internal-package-contract": patch
---

A contract run no longer deletes the `.stryker-tmp` sandbox of a mutation run that was already going in the same
folder, so checking one thing while mutation runs no longer stops it.
