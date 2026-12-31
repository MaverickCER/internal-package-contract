---
"@maverickcer/internal-package-contract": minor
---

Breaking: three functions in managed copies take one options object instead of four arguments:
`auditNodeLines({ workflow, manifest, options, on })` in `test/_ipc/ci-jobs.ts`, and
`loadTsconfigPaths({ product, root, tsconfig, fs })` and
`resolveAliasImport({ specifier, importingFile, resolution, cache })` in `src/_ipc/resolve-tsconfig-paths.ts`.
`loadTsconfigPaths`'s `tsconfigOption` argument is now the `tsconfig` key. There is no overload: a call that still
passes the arguments in order throws a `TypeError` that gives the new call form. MIGRATING.md lists each function
with its keys.
