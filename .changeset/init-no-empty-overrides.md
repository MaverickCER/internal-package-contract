---
"@maverickcer/internal-package-contract": patch
---

`init` in an existing package adds `scripts`, `devDependencies` or `overrides` to `package.json` only when it has
something to put there, so a package that needs no override gets no empty `"overrides": {}`.
