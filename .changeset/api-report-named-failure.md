---
"@maverickcer/internal-package-contract": patch
---

`tool api-report` exits 1 with a line naming the cause when typedoc is missing, cannot start or exits non-zero, in
place of an unhandled error. It runs the package's own typedoc with Node, without `npx`.
