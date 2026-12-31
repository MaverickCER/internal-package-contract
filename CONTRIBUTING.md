# Contributing

## Before you start

- `npm ci`, then `npm run contract`: the full gate CI runs on a push to `main` (`.github/workflows/ci.yml`,
  `npm run contract -- --scope auto`). Pre-push runs it without Coverage, Crap and Mutation. A pull request runs
  the subset the change can reach (`--scope auto`), and Coverage is "not evaluated" there. The full run is the
  push to `main` after the merge. A pull request whose change touches no mutated file can therefore merge and go
  red on `main`.
- The hooks are this repository's own `hooks/` directory, pointed at by `core.hooksPath`; a fresh clone sets
  that with `node bin/contract.mjs install-hooks`. They are a convenience: CI is the gate.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) and carry no
  `Co-Authored-By` trailer; commitlint on `commit-msg` and the `Commits` check reject both
  (`config/commitlint.config.mjs`; `test/commitlint-baseline.test.ts`).
- Every change lands through a pull request. The `main` ruleset blocks deletion and force-pushes. It requires a
  pull request with resolved review threads, two approvals including a code owner's (a push dismisses earlier
  approvals), and the `contract`, `self-check` and
  `windows-smoke` status checks, strict. `self-check` passes only when `contract`, `node-floor`, `node-26`, `mutation` and
  `service-mongodb` all passed.
  `windows-smoke` runs `npm run check`, `npm test`, the platform-skip gate (`ci/platform-skips.ts`) and the scaffold smoke on Windows, not the full contract.
  Jobs that gate through `self-check`, which waits on each and fails when one fails: `node-floor`, `node-26`, `mutation-plan`, `mutation` and
  `service-mongodb`. `mutation` runs as several jobs, one per slice, and `mutation-plan` counts them. `typescript-7` is advisory. `release` runs only after `self-check` passes on a push to
  main, and calls `release.yml` to tag (see "Releasing"). The admin role can bypass by pull request. The ruleset itself lives in GitHub's
  settings. `test/readme-self-contract-counts.test.ts` fails when this list, `SECURITY.md` and the jobs in
  `ci.yml` disagree.
- Changes meant to ship in the next version need a changeset: `npx changeset` (see "Releasing").

## Making a change

1. Branch from `main`.
2. Write the test first (see "Test first"), then the change.
3. `npm run contract` locally before opening a pull request.
4. Open a pull request. CI re-runs the same contract; merge once it is green.

## Test first

A change in behavior starts with a test:

1. Write the smallest test that specifies the next behavior, and run it. It has to fail, and for the reason you
   expect. A bug fix starts with a test that reproduces the bug.
2. Write only enough code to make it pass.
3. Refactor with the suite green, then repeat.

Tests specify observable behavior and its boundaries, not how the code is built. State the rule once at the
suite level, and in an ADR when the reason is architectural, rather than in every test name.

CI enforces that the tests pass and that coverage, mutation and lint hold:

- coverage: 80% for each of four measures over `checks/`, `runtime/`, `scripts/` and `bin/`
  (`vitest.config.ts`);
- mutation: zero survivors (`stryker.config.mjs`).

A test skips only on a platform: the operating system or the user the tests run as. Every skip is listed in
`test/meta/skip-list.json` by file, title and condition, and `test/meta/skip-list.test.ts` fails when the list and the
tests differ. A Windows skip is also listed in `test/platform-skips.json`, with its line and the POSIX behavior it needs,
and `ci/platform-skips.ts` checks each run's report against it. A platform branch inside a test or hook body fails as a
silent skip. One is allowed only in a setup helper that neither asserts nor returns per platform, such as
`writeStandIn` in `test/env.test.ts`.

CI cannot show which was written first, so a bug fix, new behavior or security change says in its pull request
which test failed first. A documentation-only change does not need this.

## One standard, not two copies

The standard lives once, in `checks/` (`checks/standard.ts`'s `createStandardChecks` is the map of every check).
`contract.ts` wraps it for a consuming package, and `repo-contract`'s own self-contract composes the same map,
overriding only what it must. When you change a check, you change it for every package. When `repo-contract`
needs something different, make it an explicit override there, with a reason, not a fork.

## Adding a check

A check is one file, one registration and one test.

1. **Write it** in `checks/<kebab-name>.ts` as a factory, `camelName(): CheckDefinitionConfig`, with two parts.
   `run` is the argv of the tool, named by its bin, so the tool must be a dependency of this package.
   `policy({ result })` turns the tool's output into `{ outcome, rationale }`. Policy decides pass or
   fail; the tool's exit code is evidence. Reuse `describeAbnormalTermination`, `combineOutput` and `resolveConfig` from
   `checks/shared.ts`. A rationale says what was checked and what to do next; repo-contract rejects vague ones
   (its ADR 0016).
2. **Keep the scan path in the second slot.** A check that scans the source tree writes `run` as
   `[tool, "src", ...flags]`. This repository has no `src/`; `repo-contract.config.ts` retargets that slot at the
   trees named in `scope.mjs`, so another shape breaks self-hosting.
3. **Register it** in `checks/standard.ts` under a PascalCase id. Declaration order is the schedule: writers
   first, then the `Build` barrier, then readers. `contract.ts` picks it up from there; `repo-contract.config.ts`
   lists its checks explicitly, so add it there too if it applies to this repository.
4. **Test it** in `test/<name>.test.ts`, modeled on `test/docs-markdown.test.ts`. Build a context with
   `makeContext` and `makeResult` from `test/support.ts`. Point `process.cwd()` at a temporary directory, and
   assert the exact `outcome` and `rationale`. Cover each branch of the policy and each way `run` is built;
   `Mutation` requires it.
5. **Document it**: add a row to the matching phase table in `docs/check-reference.md`. Run `npm run docs:checks` to write the check
   page from the doc comment at the top of your check. Update the id list
   in `test/contract.test.ts`, which pins the ids.
6. **Run it**: `npm run contract -- --checks YourCheck` while developing, then the full `npm run contract`. Add
   a changeset: a new blocking check changes the standard for every package, so choose the bump deliberately.

Every `eslint-disable` must give a reason, name a rule, close itself, be unique and be needed
(`eslint.config.mjs`). Stryker and v8 comments are covered by `Suppressions`.

## Releasing

Releases are [Changesets](https://github.com/changesets/changesets)-driven. Add a changeset (`npx changeset`)
alongside the pull request that introduces the change. Merging the "chore: version packages" pull request bumps
`package.json` and `CHANGELOG.md` and tags a release through `.github/workflows/release.yml`. That workflow
installs with `--ignore-scripts`, runs `npm run version` and creates a GitHub Release. It tags only a tree whose
contract run passed. Its own run on the push often starts while that contract run is going, so CI calls it again
(`workflow_call`, `tag-only: true`) from the `release` job of `.github/workflows/ci.yml` once every gate passes
on the push to main, and that run tags. No workflow here starts from another run's event. Once the owner sets the
`NPM_PUBLISH` repository variable, its `publish` job publishes the tagged commit to npm with provenance, and
`verify-npm` installs that version from the registry and runs it. Until then the owner publishes by hand.

### First publish

npm configures a trusted publisher only for a package that already exists on the registry, so the first version
goes out by hand and the workflow publishes every later one:

1. From the tagged release commit, with 2FA on the npm account, run `npm publish --ignore-scripts`.
   `publishConfig` makes it public. It carries no provenance, because npm adds provenance only to a publish from CI.
2. On npmjs.com, open the package's Settings, then Trusted publishing, and add GitHub Actions with this repository
   twice: once with the workflow filename `release.yml` and once with `ci.yml`. The tag, and so the publish, can
   come from either run, and when CI calls `release.yml` npm checks the calling workflow's name, `ci.yml`. npm also
   requires `id-token: write` in both the calling and the called workflow: `ci.yml`'s `release` job grants it and
   `release.yml`'s `publish` job declares it, each top level staying read-only. Tick
   "allow npm publish" on each: a new configuration allows only `npm stage publish` until you do, and the
   `publish` job runs `npm publish`. The CLI equivalent is
   `npm trust github @maverickcer/internal-package-contract --file release.yml --allow-publish`, then the same
   with `--file ci.yml`.
3. Set the repository variable `NPM_PUBLISH` to `true`.

A new trusted publisher configuration expires unless a publish through it succeeds within 2 days, so do steps 2
and 3 when the next release is ready to merge. If it expires, delete it, add it again, and merge the release
within 2 days. Source: <https://docs.npmjs.com/trusted-publishers> and `npm help trust`.

Tag scheme: every release is tagged `v<major>.<minor>.<patch>`. The floating `v<major>` tag (`v0` while 0.x)
moves to the newest release of that major, never across a major. The tag ruleset forbids updating or
deleting `v*.*.*` tags but not creating one, so never push a stray local tag (`git push --tags` would create it).
Consumers pin a release tag, or the commit it points at (see SECURITY.md).
