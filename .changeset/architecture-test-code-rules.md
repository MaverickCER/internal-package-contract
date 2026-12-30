---
"@maverickcer/internal-package-contract": patch
---

`Architecture` lets test code import test code: a file under a `test`, `tests`, `__tests__` or `__mocks__` folder may
import another one. Source outside those folders may not import test code. An import with a query
(`./x.js?second-copy`, a second instance for a test runner) resolves like the same import without it. Nothing to move.
