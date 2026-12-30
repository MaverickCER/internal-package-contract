---
"@maverickcer/internal-package-contract": minor
---

New export `./eslint-typed`: `createTypedConfig({ tsconfigRootDir })` returns one ESLint block with the type-aware promise
rules `no-floating-promises`, `no-misused-promises` and `await-thenable`, among others, as errors, over `src/`, `test/` and
`examples/` TypeScript. Spread it after the baseline: `[...baseline, ...createTypedConfig({ tsconfigRootDir:
import.meta.dirname })]`. The `./eslint` baseline stays untyped.
