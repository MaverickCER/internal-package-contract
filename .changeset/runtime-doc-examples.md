---
"@maverickcer/internal-package-contract": patch
---

The managed runtime files (`runtime/*.ts`, copied into a package by `sync`) give every exported function a summary, an `@param` for each parameter, `@returns` and a fenced `@example`, and every other export a summary. A package that re-exports one, such as `formatDisplayPath`, passes `DocComments` with the doc comment it carries. This package's tests compile each example against its file and run it. Run `npx internal-package-contract sync` to take the new copies.
