---
"@maverickcer/internal-package-contract": patch
---

The Stryker packages require ^10.1.1, the first `@stryker-mutator/vitest-runner` release that joins test names the
way Vitest 5 matches them. With runner 10.0.0 and Vitest 5 every mutant runs zero tests and survives. `Mutation`
recognises the 10.1.1 runner as fixed and leaves it alone; an older runner a consumer installs itself is patched when the run starts.
