# Shared files and build helpers

For a maintainer who wants to know which files are managed copies and which scripts run from the standard.

## Build and release helpers

The scripts every package would otherwise copy run from here as `internal-package-contract tool <name>`:

- `size`: fails when an entry point is over its gzip budget, the default export of `ci/size-budgets.mjs`. Each
  entry is measured as an app's production build ships it, as size-limit measures it: bundled on its own with
  every chunk its static imports reach, every export kept, tree-shaken, minified, other packages left out, each file
  gzipped on its own. What it loads later through `import()` is reported apart and not held to the budget
  (`test/package-tools.test.ts`). An empty list fails, and so does
  an entry that is not `{ label, file, maxGzipBytes }` with non-empty strings and a whole number of bytes above 0.
  `--json <file>` also writes the sizes.
- `badges`: writes the coverage and size badges from their summaries.
- `api-report`: fails when `docs/api-report/` is not what `typedoc.markdown.json` generates. That run loads every
  plugin the package's `typedoc.json` loads, its own and the bundled ones, then `typedoc-plugin-markdown`
  (`config/typedoc-markdown.mjs`; `test/typedoc-markdown-config.test.ts`). It runs the package's own typedoc, an
  optional peer of this package. When typedoc is missing, or exits non-zero (with `treatValidationWarningsAsErrors`, a
  warning does that), the tool exits 1 with a line that names the cause and the next step.
- `cjs-interop`: makes `require()` of the built ESLint plugin return the plugin.
- `compiler-isolation`: fails when a client entry can reach the bundled TypeScript compiler.
- `ambient`: the `AmbientCapabilities` answer, without the contract.

## Shared files

Files that are the same in every package are managed copies: one place to change, a drift check for the rest.
The workflows (`release`, `scorecard`, `env-rotation`, `sync-internal-package-contract`) and
`.changeset/config.json` are always managed (`scripts/managed-files/inspect.mjs`; `test/managed-files.test.ts`).
Opt-in copies are enrolled with `sync --add <name>` and restored with `sync --apply --update`:

- `.editorconfig`, `typedoc.markdown.json` and `benchmarks/budgets.mjs`.
- The two benchmark guides.
- The shared runtime modules under `src/_ipc/`.
- The official schemas a package's tests validate against (`schema-sarif-2.1.0`,
  `schema-oscal-assessment-results-1.1.2`, `schema-cyclonedx-1.6` with its SPDX and JSF references). They are
  carried into `test/fixtures/standards/` with a README that records each release URL and SHA-256.
  `test/standard-schemas.test.ts` fails if a byte changes.

Two test-support copies carry a gate into each package's own suite. `ci-jobs-test` fails when a job of `ci.yml`
is not waited for by `required`. `vm-bundle` runs a browser bundle in a `vm` context with no Node globals.

### Documenting the environment

`internal-package-contract env` writes `docs/ENVIRONMENT.md` from `ci/env.schema.ts`, the credentials and
settings a package depends on, read with env-cap and never run. What the standard itself reads (`PIN_SYNC_TOKEN`,
`SOCKET_SECURITY_API_KEY`, its tool settings) is declared once in this package's own `ci/env.schema.ts`. The
cross-package discovery of env-cap includes that file in every consumer's document. A package's own file holds
only what is particular to it. The scaffold adds `docs:env` and a weekly `env-rotation.yml`. That workflow opens
one issue when a credential with an `expiresAt` is due, and closes it when nothing is. Nothing in it is
required: every variable has a default and no manifest is generated. `EnvContract` fails when the generated
document is out of date and only warns on credential dates. `env --check` exits 1 on the same stale document,
for a script that wants to gate on it.

### env-cap and data-cap, carried by this package

Every entry point of `env-cap` and `data-cap` is handed on, so a consumer installs neither and lists neither.
`test/reexports.test.ts` checks that each is the very module the package ships:

| Instead of                   | Import                                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@maverickcer/env-cap`       | `@maverickcer/internal-package-contract/env-cap`                                                                                                |
| `@maverickcer/env-cap/build` | `@maverickcer/internal-package-contract/env-cap/build` (also `/node`, `/evidence`, `/helpers`)                                                  |
| `data-cap`                   | `@maverickcer/internal-package-contract/data-cap`                                                                                               |
| `data-cap/build`             | `@maverickcer/internal-package-contract/data-cap/build` (also `/runtime`, `/runtime/cache`, `/runtime/retry`, `/node`, `/evidence`, `/helpers`) |

This package is a development dependency, so these are for code that never ships. Production code depends on the
library itself.

**Next:** [Customizing](customizing.md).
