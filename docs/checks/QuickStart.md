<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# QuickStart

For a maintainer whose `contract` run reports `QuickStart` and wants to know what it reads and why it fails.

The README's first commands work against the tarball npm would publish.

It is off until the package names it: `internal-package-contract add check QuickStart`.

## Reads

The fenced `sh` block between `<!-- quick-start:begin -->` and `<!-- quick-start:end -->` in `README.md`, through repo-contract's `quickStart` preset and `repo-contract quick-start --json`. That command packs the package and makes an empty project: a directory holding only a package.json. The command that installs the package installs the tarball instead. Then each line runs in a shell, in order, within five minutes in total.

## Fails when

Fails on a command that exits non-zero or outlasts the budget, with its last output. Fails on a README with no marked block, on a malformed block, and on a block that never installs the package. Never warns on a finding.

## Passes when

None of the conditions above holds.

## Exceptions

None for a finding. One degradation, `QuickStart:network`: a command that failed with a network error code (`ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`). It warns locally. Under `--strict`, the CI default, it fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:QuickStart:network`. Any other failed install is a finding. A broken first install is what this check exists to catch, so `PackedConsumer:install`'s wider rule is not copied.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

Not in the standard set: a package turns it on by name (`add check QuickStart`). It then waits on `Tests`, so the build it packs is done and two packs never race.

## Run it alone

```sh
npx internal-package-contract --checks QuickStart
```

**Next:** [Customizing](../customizing.md).
