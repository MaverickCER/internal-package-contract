---
"@maverickcer/internal-package-contract": minor
---

Each check, preset and config can be used on its own. `@maverickcer/internal-package-contract/checks/presets` exports
`selectPresetChecks(name, checks)` with four named presets: `minimal` (`Format`, `Lint`, `Typecheck`, `Tests`),
`library` (the whole standard), `app` (the standard without `ApiContract` and `PackedConsumer`) and `docs-only`
(the documentation checks). The README's "Three ways in" section shows the whole standard, a preset and one item,
and how to replace a check by its id.

Each `OPTIONAL_CHECKS` entry carries `turnedOnBy`, one line saying what turns the check on, repeated in the
README's "Optional checks" table. `getIsRealDay`, `computeRemediationDue` and `REMEDIATION_DAYS` live in `checks/remediation.ts`,
so `BuiltChunks` and `SecurityDevDeps` import that module, not `SecurityDeps`; `checks/security-deps` re-exports them.
`benchmark-record.yml` and `deploy-pages-typedoc.yml` give every input a description.

To move: nothing, unless you import `OPTIONAL_CHECKS` and build its entries by hand; add `turnedOnBy` to each.
