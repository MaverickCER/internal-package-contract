---
"@maverickcer/internal-package-contract": minor
---

The npm name is `@maverickcer/internal-package-contract`. The `internal-package-contract` command and the
`"internal-package-contract"` settings key in package.json keep their names.

To migrate, run `npx -p @maverickcer/internal-package-contract@0.22.0 internal-package-contract upgrade v0.22.0`. It renames the devDependency, the import specifiers
(`"@maverickcer/internal-package-contract/eslint"` and the like) and the `node_modules/` paths in the files git
tracks, and leaves the settings key alone. While a package keeps the old name, `PinConsistency` fails with that
command, and `sync --apply` stops before writing files that import the new name. MIGRATING.md lists each step.
