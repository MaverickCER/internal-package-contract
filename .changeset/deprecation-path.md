---
"@maverickcer/internal-package-contract": minor
---

`ApiContract` fails a branch that removes an export, property or enum member the last release did not mark `@deprecated`. Deprecate in one release and remove in a later minor (a later major from 1.0.0). A deprecated class deprecates its own members. To opt out, set `"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in `package.json`.
