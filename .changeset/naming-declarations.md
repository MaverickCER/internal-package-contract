---
"@maverickcer/internal-package-contract": minor
---

Breaking: `Naming` also reads hand-written declaration files (`.d.ts`, `.d.mts`, `.d.cts`). A method, a
function-typed property, a `declare function` or a function-typed `declare const` that is declared only there is held
to the same rules as source, so a name that exists only in a declaration can newly fail. Generated declarations are
not read: `dist/`, the API report folders and the baselines under `.repo-contract/api-contract/`.
