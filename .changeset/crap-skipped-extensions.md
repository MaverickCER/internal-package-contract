---
"@maverickcer/internal-package-contract": patch
---

`Crap` names how many `.mjs`, `.cjs`, `.mts` and `.cts` files its scan paths hold, because crap4ts reads only `.ts`,
`.tsx`, `.js` and `.jsx` and gives those files no CRAP score. Coverage and Mutation judge them. Nothing passes or
fails differently.
