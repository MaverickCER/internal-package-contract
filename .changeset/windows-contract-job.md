---
"@maverickcer/internal-package-contract": minor
---

The scaffolded `contract.yml` has a `windows` job that runs `npm run contract` on `windows-latest` without `Mutation`, `Accessibility` and `SecuritySocket`, and the `required` job waits for it. To move: copy the `windows` job and add it to `required.needs` in your `.github/workflows/contract.yml`.
