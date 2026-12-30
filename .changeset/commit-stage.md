---
"@maverickcer/internal-package-contract": minor
---

`internal-package-contract commit-stage` runs Prettier's check, ESLint and secretlint on the staged files, prints each step's time, and fails when a step fails or the total passes 10 seconds. `--budget-ms <n>` sets another budget.
