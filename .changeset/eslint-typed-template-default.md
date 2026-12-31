---
"@maverickcer/internal-package-contract": minor
---

The template's `eslint.config.js` turns on the type-checked tier from `./eslint-typed` (`no-floating-promises`,
`no-misused-promises` and `await-thenable`, each an error). `upgrade` names the two lines to add when a package's
ESLint config does not use the tier yet. MIGRATING.md, "To 0.22.0", says how to turn it on and what leaving it out
loses.
