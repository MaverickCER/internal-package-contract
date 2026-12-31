---
"@maverickcer/internal-package-contract": patch
---

`ApiContract` and `update-baseline` accept two `apiTargets` subpaths that name one entry point: each counts as
guarded. Before, only the last one did, and the other was reported as an export no entry point documents.
