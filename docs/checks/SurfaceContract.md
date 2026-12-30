<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SurfaceContract

For a maintainer whose `contract` run reports `SurfaceContract` and wants to know what it reads and why it fails.

The CLI, schema, action and workflow surface changed no more than the changesets declare. That surface has three parts. First, the `--help` and exit code of each `bin` and of each command its help lists. Second, the JSON files `exports` serve. Third, the inputs, secrets and outputs of the root `action.yml` and of each reusable workflow. With `surfaceRenderers` in package.json it also holds the headings of generated documents. `ApiContract` guards the types; this guards the rest.

## Reads

Package.json, the current surface (`scripts/surface-contract/collect.ts`), and the committed `.repo-contract/surface-contract/baseline.json`. Also the pending `.changeset/*.md`, and `CI`. All through `scripts/surface-contract/run.ts`.

## Fails when

Fails when the difference requires a higher release level than the changesets declare. Fails when the baseline records another version than package.json. The release did not refresh it, so later changes would pass unjudged. The `version` script runs `update-baseline`, so the release pull request carries the refreshed baseline. Fails when the branch rewrote the baseline while package.json keeps the base branch's version (scripts/baseline-guard.mjs). Without the base branch in the clone, that comparison is skipped. Fails under `CI` when the package has a surface and no committed baseline. CI never creates one, so deleting the file is not a way past the gate. Never warns. Locally with no baseline, the first one is written and must be committed.

## Passes when

Passes with no CLI, schema or action.

## Exceptions

None. Add a changeset at the required level, or run `internal-package-contract update-baseline` after a release.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract. The self-contract baselines this package's own CLI text.

## Limits and examples

Limit: a behaviour change behind an unchanged `--help`, or in the files a CLI writes, is invisible here.

## Run it alone

```sh
npx internal-package-contract --checks SurfaceContract
```

**Next:** [Customizing](../customizing.md).
