# CI and the gates

For a maintainer who wants to know which gate runs where and what blocks a merge.

## Where each gate runs

A check only matters where something fails when it is false. This table is the map; every page of this
documentation names its row.

| Gate                             | Runs                                                                    | What it decides                                                                                                                                                                             | Limit                                                                                                                                                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git hooks in a consumer          | `pre-commit`, `commit-msg`, `pre-push`, after `init` or `install-hooks` | Nothing: a local convenience. `pre-commit` runs `--scope affected`; `pre-push` skips Coverage, Crap and Mutation                                                                            | Opt-in. `GitHooks` only warns when they are missing. `--no-verify` is not detectable; CI is the gate                                                                                                                                      |
| The consumer's `contract` job    | `.github/workflows/contract.yml`, `npm run contract -- --scope auto`    | The merge. Each consumer's ruleset requires `contract` (strict: branch up to date) and review-thread resolution; `BranchProtection` checks it                                               | A pull request runs the affected scope only; the full run is the push to `main` after the merge. Admin role can bypass the ruleset by pull request                                                                                        |
| The consumer's `required` job    | Same workflow; waits for `node-floor` and `typescript-7`                | Fails unless every job it needs finished `success`                                                                                                                                          | `init` writes `required` into the ruleset it creates; an older repository adds it by hand. The three current consumers' rulesets require it. `BranchProtection` fails when the workflow has a `required` job the ruleset does not require |
| The release `build` job          | `release-npm-changesets.yml`, on a push to `main`                       | Refuses to pack a tree whose run did not pass `contract` and, where the run has it, `required`. Runs `npm run verify`, `PromptBlocks` under `IPC_RELEASE=1`, and imports the packed tarball | Shape-tested only (`test/release-workflow.test.ts`); no test runs the workflow end to end                                                                                                                                                 |
| The release `publish` job        | Same workflow, default branch only                                      | Publishes the exact tarball with OIDC provenance, then fails if npm does not serve the version with its attestation                                                                         | A GitHub Release that fails to create cannot fail the run (`continue-on-error`)                                                                                                                                                           |
| This repository's own `contract` | `.github/workflows/ci.yml`, required by the `main` ruleset              | Whether the standard passes its own standard: 39 checks from `repo-contract.config.ts`, Mutation at zero survivors                                                                          | 26 standard checks are not run here; the config lists each one with its reason. `typescript-7` is advisory                                                                                                                                |

Each row names the test, check or workflow that fails when it is false. The rulesets the rows mention are GitHub
settings, not files in this repository. `BranchProtection` checks a consumer's `contract` and `required` rules; any other ruleset
fact is verified with `gh api repos/<owner>/<repo>/rulesets`.

## CI in a consumer

`init` writes [`.github/workflows/contract.yml`](../template/contract.yml). Its `contract` job:

- checks out with `fetch-depth: 0`, so `Commits` has the base branch;
- grants `security-events: read`;
- passes the Socket key and `GH_TOKEN`;
- runs `npm run contract -- --scope auto`;
- uploads `reports/contract`.

Six more jobs feed a `required` job that fails unless each finished `success`. `node-floor` runs the packed package on
exactly the lowest Node.js `engines.node` allows (`>=22.12.0` sets up 22.12.0, never the newest 22). It builds and packs
on 24. `internal-package-contract node-floor --output "$GITHUB_OUTPUT"` reads the exact minimum, failing on a range
with no lower bound. It writes a fresh consumer in a new temp folder, refusing one with a `node_modules` in a folder
above it. Then, on the floor, the job installs the tarball, loads every export (`exports.mjs`, which also fails when a
dual entry's import and require sides export different names) and runs the package's `scripts/smoke-floor.mjs
<consumer>` from the checkout. A missing smoke script fails the job. `nodeFloor` in package.json
"internal-package-contract" declares `consumerDependencies` (peers installed beside the tarball at their
package-lock.json version) and `skipExports` (each `{ "export", "reason" }`, printed by the job). `EngineMatrix`
counts this job as testing the floor (`test/node-floor.test.ts`, `test/engine-matrix.test.ts`). `node-26` builds and tests on Node.js 26, the Active LTS line in the
release schedule the standard records (`runtime/ci-jobs.ts`). `typescript-7` type-checks under TypeScript 7.

On Node.js 26, `internal-package-contract` and `update-baseline` print one line to stderr when the process preloads a
TypeScript file through `--import`, in `NODE_OPTIONS` or on the command line:
`[DEP0205] DeprecationWarning: module.register() is deprecated. Use module.registerHooks() instead.` The commands load
TypeScript config files with tsx. tsx 4.23.16 uses `module.registerHooks()` unless such a preload is present, and then
falls back to `module.register()`, which Node.js 26 marks deprecated. The warning changes no check result and no exit
code. A step that treats any stderr output as a failure can preload a JavaScript file that imports the TypeScript one
instead, as this repository's tests do (`test/setup-git-write-guard-child.mjs`).

`windows` runs `npm run contract` on `windows-latest`, without `Mutation`, `Accessibility` and `SecuritySocket`, so
path, line-ending and process-kill differences show before a release (`test/template-windows-job.test.ts`).
`ci-options` reads what
the package asks of CI. `code-scanning` uploads `reports/contract/report.sarif` to GitHub code scanning when the
package sets `"ci": { "codeScanning": true }`. A failing check whose report names a file and line shows on the pull
request at the first place it names; GitHub annotates only a result's first location, and a failing check whose report
names no place does not show in code scanning. It needs code scanning on for the repository, and it uploads nothing from a fork's pull request. Only that job holds
`security-events: write`.

A package whose tests need Postgres opts in from `package.json`:

```json
"internal-package-contract": { "ci": { "services": ["postgres16"] } }
```

The `contract` job then starts Postgres 16, pinned by digest, waits for `pg_isready`, and installs `psql`. Tests
read `CONTRACT_TEST_PG_URL` (a `postgresql://` URI, read the same way by libpq and the pg client) and `CONTRACT_TEST_PSQL` (the psql path). Without the key no
container starts, both variables are empty, and a suite that skips on an empty value passes.

A package whose tests need MongoDB lists `mongodb8`, alone or next to `postgres16`. The `contract` job then starts
MongoDB 8.0, pinned by digest, as a one-member replica set listening on the runner alone, because transactions need
a replica set. Tests read `CONTRACT_TEST_MONGODB_URL`
(`mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`), which is empty without the key. The two
services offered are `postgres16` and `mongodb8`. Another name fails `ci-options` with the list of valid ones.

What the ruleset requires decides what blocks a merge. `init --github` writes a ruleset requiring `contract` and
`required`, both pinned to the GitHub Actions app (`scripts/github-repo.mjs`). A repository that predates that
must add `required` itself. Until it does, `node-floor`, `node-26`, `typescript-7` and `windows` are advisory there. `BranchProtection`
checks for `contract`, and for `required` where the workflow defines that job, so such a repository fails it until
its ruleset names `required`. The
`ci-jobs-test` managed copy fails when a job is missing from `required.needs`. The template is not a
managed file: a consumer may edit it without `ManagedFiles` noticing.

**Next:** [Release](release.md).
