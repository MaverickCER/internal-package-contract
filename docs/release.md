# Release

For a maintainer who ships a package under the standard and moves it to a newer release.

## Release

`init` writes [`.github/workflows/release.yml`](../template/release.yml), a thin caller of this repository's
[`release-npm-changesets.yml`](../.github/workflows/release-npm-changesets.yml), pinned by full commit SHA with the
release tag in a comment. A fix in the reusable workflow reaches a consumer when the consumer re-pins that SHA;
`dependency-pin-sync.yml` opens that pull request. Nothing reaches a consumer without a change in its own
repository. The caller needs the `version` and `release` scripts and the consumer's npm trusted publisher
registered. `init` writes `.changeset/config.json` but not those scripts, and never registers the publisher.
Pass `roll-floating-major-tag: false` for an npm-only consumer with no composite GitHub Action.

The reusable workflow is three jobs (`test/release-workflow.test.ts` pins the shape):

1. `version` holds no npm identity. It generates a changeset for a commit that has none, from its Conventional
   Commit type; a `Changeset: <bump>` trailer overrides the type. Below 1.0.0 a generated bump never exceeds
   minor. It opens or updates the "chore: version packages" pull request and dispatches CI on it. A person
   merges it; a major crossing is a `::notice`, not a block.
2. `build` is read-only. It installs with `--ignore-scripts` and runs `npm run verify` when the package defines it.
   It requires a workflow run on a commit with exactly this tree to have finished a job named `contract` with
   success. It then runs `PromptBlocks` and `SiblingRanges` under `IPC_RELEASE=1`, packs the tarball and installs it into a clean
   project. It looks for `contract` and, when the run has one, `required`. It then writes the SBOM (below).
3. `publish` checks out and installs nothing. From the default branch only, it publishes the exact tarball with
   OIDC and provenance (no `NPM_TOKEN`), and signs a GitHub build-provenance attestation for the same file. It
   then tags the release, moves the floating `v<major>` tag within its major and creates a GitHub Release
   (`continue-on-error`) that carries the SBOM. It fails unless npm serves the version with its attestation.

The `version` script runs `internal-package-contract release-files` after the build. That runs `update-baseline`,
then `generate`, then `skill` and `site` when the package has `docs/skill.json` and `docs/site.json`, and stops at the
first that fails. The "chore: version packages" pull request therefore carries the API and surface baselines, the
generated regions, `documentation.json`, the skill and the landing page at the new version. `GeneratedRegions`,
`LandingPage` and `AgentSkill` fail on a file that differs from what those commands write; in a release run
(`IPC_RELEASE=1`) a package with `docs/skill.json` fails until `AgentSkill` is on. `ApiContract` and
`SurfaceContract` fail on any baseline that records another version than `package.json`
(`test/api-contract-check-exact.test.ts`, `test/surface-run.test.ts`). A release that skipped the refresh
therefore fails its own pull request instead of letting later changes pass unjudged. A version bump is never
a declaration: only a changeset at the required level satisfies a diff. The template's `version` script and
this repository's own both run `release-files`. [`api-baseline-sync.yml`](../.github/workflows/api-baseline-sync.yml) remains
for a package whose `version` script cannot build.

After a release, `internal-package-contract verify-release` downloads the version the registry serves and compares
every file with the same file at the release tag. A file that differs, or that the tag lacks outside a built folder
(`dist/` unless `--built <folder>` says otherwise), exits 1 and names it. `package.json` is compared on the fields
a consumer receives, because npm rewrites the rest. `PackedConsumer` asks the same question of the tarball before the
release; this asks it of what was published (`test/verify-release.test.ts`).

### Commit stage

`internal-package-contract commit-stage` runs Prettier's check, ESLint and secretlint on the staged files and prints
each step's time. It fails when a step fails or the total passes 10 seconds (`--budget-ms` changes the budget). The
commit message is linted by the `commit-msg` hook with `config/commitlint`. The `pre-commit` hook runs the wider
affected-scope contract, which has no time budget (`test/commit-stage.test.ts`).

### What a release carries, and the standards it follows

| Item               | Standard                                                               | What the workflow does                                                                                                                                                                                                                                      | Pinned by                                                            |
| ------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| SBOM               | CycloneDX 1.6, JSON                                                    | The `build` job runs Syft with `cyclonedx-json@1.6` on the unpacked tarball and the lockfile beside it, fails unless the file says `bomFormat` CycloneDX and `specVersion` 1.6, and the `publish` job attaches it to the GitHub Release as `sbom.cdx.json`. | `test/release-workflow.test.ts`                                      |
| Build provenance   | SLSA build provenance in an in-toto statement, signed through Sigstore | The `publish` job runs `actions/attest-build-provenance` on the tarball with `id-token: write` and `attestations: write`. The caller grants the same two permissions.                                                                                       | `test/release-workflow.test.ts`, `test/workflow-permissions.test.ts` |
| Packaging          | publint                                                                | `Packaging` lints the packed tarball.                                                                                                                                                                                                                       | `test/packaging.test.ts`                                             |
| License and holder | SPDX identifiers in the REUSE 3.3 layout                               | Every shipped source file starts with `SPDX-License-Identifier` and `SPDX-FileCopyrightText` comments. `REUSE.toml` covers files that cannot hold a comment.                                                                                                | `test/spdx-headers.test.ts`                                          |
| Changelog          | Changesets format                                                      | Described below.                                                                                                                                                                                                                                            | none                                                                 |
| Commit messages    | Conventional Commits 1.0                                               | `Commits` runs commitlint with `@commitlint/config-conventional` over `origin/main..HEAD`, and the `commit-msg` hook runs it on each message.                                                                                                               | `test/commits.test.ts`, `test/commitlint-baseline.test.ts`           |

Verify a downloaded tarball against its attestation with the GitHub CLI:

```sh
gh attestation verify <package>.tgz --repo <owner>/<repo>
```

The command succeeds when a Sigstore-signed attestation for that file's digest names the repository's workflow as its
builder. The attestation records the workflow, the commit and the runner. This repository does not claim a SLSA
build level, and does not run a REUSE linter; `test/spdx-headers.test.ts` checks the headers only.

`CHANGELOG.md` is written by `changeset version` with `@changesets/cli/changelog`. Each release is a `## <version>`
heading with `### Major Changes`, `### Minor Changes` and `### Patch Changes` lists, one entry per changeset,
each prefixed with a short commit hash. It follows [Semantic Versioning](https://semver.org/), but it is not the
[Keep a Changelog 1.1](https://keepachangelog.com/en/1.1.0/) layout: it has no `Added`/`Changed`/`Fixed`
sections, no release dates and no `[Unreleased]` section. Each entry starts as a changeset file in `.changeset/`.
The reusable release workflow writes one from a commit's Conventional Commit type when the commit has none.
Commit messages follow Conventional Commits 1.0, enforced by `Commits`.

## Moving to a new release

`internal-package-contract upgrade vX.Y.Z` runs these steps:

- installs the release;
- re-pins the workflows that call its reusable workflows;
- brings the managed files up to date (`sync --apply --update`);
- regenerates the generated regions (`generate`);
- regenerates the agent skill (`skill`), when the package has `docs/skill.json` or turns on `AgentSkill`;
- regenerates `docs/ENVIRONMENT.md` (`env`), when the package has `ci/env.schema.ts`;
- regenerates the landing page, when the package has `docs/site.json`;
- copies the benchmark guides, when the package has `benchmarks/`.

It never runs `update-baseline`: the API and surface baselines follow the package's own releases.

It stops at the first failing step and leaves everything as uncommitted changes (`test/upgrade.test.ts`). The
reusable `dependency-pin-sync.yml` uses it when the installed release has it, and commits every file it changed
in the pin pull request. The step list is the outgoing release's: the move to a release that adds a step runs
without it, so run that step by hand once.

Each consumer's `sync-internal-package-contract.yml` runs daily with its own token, opens nothing when the pin is
current, and re-pins workflows in the same pull request. GitHub does not let `GITHUB_TOKEN` push a change to
`.github/workflows/*`. A pin that moves a workflow SHA therefore needs `PIN_SYNC_TOKEN`, a fine-grained token.
Its permissions and refresh steps are in [`docs/ENVIRONMENT.md`](ENVIRONMENT.md#ci-secrets-pin_sync_token),
generated from `ci/env.schema.ts`. Without the token the run falls back to `GITHUB_TOKEN`, which cannot push the
workflow change.

## What stands between a change and a release

A release is gated by evidence that already exists, not by a second system.

| Requirement                                                                    | Enforced by                                                                                            | Limit                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Quality gates pass; the branch cannot merge red                                | the consumer's `contract` and `required` jobs, both required by the three current consumers' rulesets  | admin bypass by pull request                                       |
| API and surface changes carry the right bump                                   | `ApiContract`, `SurfaceContract`, `BehaviorChanges`; a human merges the release pull request           | behavior no test covers is unseen                                  |
| Package metadata, license and contents are right                               | `Packaging`, `BundledDependencies`, `Licenses`, `GitHygiene`, `DistNoUrls`, `BuiltChunks`, `Size`      |                                                                    |
| The published types resolve under every module mode                            | `TypeResolution` on the packed tarball                                                                 |                                                                    |
| What npm would ship installs and imports for a consumer                        | `PackedConsumer`; the same script on the exact tarball in the release `build` job                      | peer-dependent entries are skipped in both places                  |
| The README's first commands work against what npm would ship                   | `QuickStart`, once turned on                                                                           | runs only the marked block; a network error is a degradation       |
| The declared minimum Node.js is tested                                         | `EngineMatrix`                                                                                         | reads the literal, not whether the job is required                 |
| Workflows and config this package owns have not drifted                        | `ManagedFiles`; `sync` shows the difference and restores only when told                                | "current" means the installed release                              |
| Third-party actions are pinned; pins agree                                     | `GithubActions`, `PinConsistency`                                                                      | offline; the SHA is not checked against this repository's branches |
| Publishing uses OIDC, no stored token, the pinned npm, the exact built tarball | `release-npm-changesets.yml` (`test/release-workflow.test.ts`)                                         | shape-tested; no test runs the workflow end to end                 |
| Publishing happens only from the default branch                                | the `publish` job's `if`                                                                               |                                                                    |
| The registry serves the version with its provenance attestation                | the last step of the `publish` job                                                                     |                                                                    |
| The package's security posture is visible and scored                           | `SecurityDeps`, `SecuritySocket`, `ScorecardWorkflow`, `CodeScanning`                                  | Socket scores the published version                                |
| The README answers whether to adopt it                                         | `ReadmeStructure`                                                                                      | structure only                                                     |
| This package's MaverickCER dependency ranges admit each one's latest release   | `scripts/check-sibling-ranges.mjs`, a step of this repository's own `release.yml` before `npm publish` | a consumer's release runs the same comparison as `SiblingRanges`   |

A single "release readiness" verdict would repeat the contract's own report. A managed-file list covering the
whole scaffold would report drift in files a package is meant to change. So `init` stays non-destructive, `sync`
is a separate act from checking, and the managed list is six files compared on what they mean.

## Stability: what a release promises

A release's version tells a consumer whether `npm run contract` can start failing:

- **patch**: a fix that makes a check more correct for a package that already satisfies the standard.
- **minor**: a new check or a stricter rule, a new export, flag or subcommand. Below 1.0.0 a stricter rule is a
  patch-level bump, as for any 0.x package.
- **major**: removing or renaming a check id, a subcommand, a flag or an export. Changing the shape of an
  exception record or of the report in `reports/contract/` is also major. Below 1.0.0 a removal is a minor.

What a gate holds to that: the check ids (`test/contract.test.ts`), and the CLI and workflow surface
(`SurfaceContract` on this repository, baseline in `.repo-contract/surface-contract/baseline.json`). The CLI
surface is the top-level `--help`, the `--help` of every command it lists, and their exit codes. The workflow
surface is the inputs, secrets and outputs of each reusable workflow consumers call. A removed command, flag,
input, secret or output is breaking. An added one is compatible, except a required input. A change to help
prose alone is compatible (`test/surface-classify.test.ts`). A behaviour change behind unchanged help is not
seen. A version change excuses a baseline edit only on a `changeset-release/*` branch. A branch other than the
release branch that changes `package.json`'s version is treated like any other branch, so its baseline edits
fail. On a pull request, a `changeset-release/*` branch counts only when it lives in this repository, so a fork
cannot borrow the name (`test/baseline-guard.test.ts`).

These are intended to follow the same levels, but nothing diffs them, so review decides:

- the `./checks/*`, `./logs`, `./config/*`, `./eslint`, `./prettier`, `./tsconfig` and `./benchmark` exports;
- the exception-record format ([EXCEPTIONS.md](../EXCEPTIONS.md));
- the `check-*.mjs` output envelopes;
- `evidence.json` / `report.json` / `report.sarif` / `junit.xml`, and the files in `schemas/`;
- the keys of the `"internal-package-contract"` section a consumer's `package.json` carries (`logs`, `checks`,
  `apiContract`, `apiTargets`, `ciJobs`, `copies`, `ambientCapabilities`, `surfaceRenderers`). The one exception: removing
  `surfaceRenderers` from a consumer reads as every heading removed, which `SurfaceContract` treats as breaking.

Everything else under `scripts/` is an implementation detail.

There is no documentation website. Its documentation is the README, the pages in `docs/`,
[EXCEPTIONS.md](../EXCEPTIONS.md), [TOOLKIT.md](../TOOLKIT.md), [SECURITY.md](../SECURITY.md),
[CONTRIBUTING.md](../CONTRIBUTING.md) and the guides in `template/`.

**Next:** [Maintaining the standard](maintaining.md).
