<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# ApiContract

For a maintainer whose `contract` run reports `ApiContract` and wants to know what it reads and why it fails.

The public TypeScript API changed no more than the branch's changesets declare.

## Reads

`typedoc.json`, whose entry points are the targets (`scripts/api-contract/targets.ts`). Then the fresh `dist/.dts/` the `Build` barrier produced, each target's committed baseline under `.repo-contract/api-contract/`, `package.json`, and the pending `.changeset/*.md`. Extraction, diff and classification live in `scripts/api-contract/check.ts`; this policy only reads its evidence.

## Fails when

Fails when the diff requires a higher release level than the changesets declare. Fails when the branch removes a member the last release did not mark `@deprecated`: a member is deprecated in one release and removed in a later one, and the removal itself needs a breaking bump, so it is never earlier than the next minor. `"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in package.json turns that rule off. Fails when a target's baseline records another version than package.json. The release did not refresh it, so later changes would pass unjudged. The `version` script runs `update-baseline`, so the release pull request carries the refreshed baselines. Fails when the branch rewrote a baseline while package.json keeps the base branch's version (scripts/baseline-guard.mjs). Without the base branch in the clone, that comparison is skipped. Fails when an exported interface with a literal `version` member changed while that literal did not. No setting or record opts out of that rule. Warns when the change could not be classified, so a person must confirm the declared bump. A target with no baseline gets its first one written and passes; commit it.

## Passes when

Passes with no `typedoc.json`: the package documents no entry points this way.

## Exceptions

None. Add a changeset at the required level (`npx changeset add`). After a release, `internal-package-contract update-baseline` regenerates the baselines.

## Runs where

Runs in the consumer `contract` job and in both git hooks, after `Build`. IPC's own self-contract leaves it out: this package has no library surface, and `SurfaceContract` guards its CLI.

## Limits and examples

Limit: a behavior change behind an unchanged type signature is invisible here. `BehaviorChanges` covers the part a test expects.

## Run it alone

```sh
npx internal-package-contract --checks ApiContract
```

**Next:** [Customizing](../customizing.md).
