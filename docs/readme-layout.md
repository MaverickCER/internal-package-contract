# README layout

For a maintainer writing the README of a published package.

A published package's README helps a developer decide whether to adopt it, so every package answers the same
questions in the same order. `ReadmeStructure` (`scripts/readme/validate.mjs`; `test/readme-check.test.ts`)
enforces the layout:

- the ten sections, in this order:
  1. **Why it exists**
  2. **How it differs**
  3. **What it does** (with `### See it run`)
  4. **Install and verify**
  5. **Fit and capabilities**
  6. **Limits and when not to use it**
  7. **Security and supply chain**
  8. **Maturity, versioning and support**
  9. **Documentation**
  10. **Next steps** (Evaluate, Integrate, Verify)
- the seven badges (CI, npm, coverage, mutation, Scorecard, Socket, license);
- 400 lines at most, a ceiling rather than a target.

It checks presence, not the values. The coverage and mutation badges read JSON the package publishes to its
Pages site, with a details file beside each:

- `coverage.json`: the lowest of four measures;
- `mutation.json`: the share of applicable mutants detected;
- `size.json`.

`scripts/run-mutation-badge.mjs` writes `docs/mutation-badge.json` from the Stryker report. Whether the prose is
true stays a human review.

**Next:** [Customizing](customizing.md).
