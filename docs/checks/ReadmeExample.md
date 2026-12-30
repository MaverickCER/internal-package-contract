<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# ReadmeExample

For a maintainer whose `contract` run reports `ReadmeExample` and wants to know what it reads and why it fails.

Runs the package's own `npm run verify:readme-example` script as a check.

## Reads

`verify:readme-example` in the `scripts` of the package's `package.json`, and the script's exit code and output. With `mustNotChange`, the script runs through `scripts/run-generated.mjs`. That wrapper hashes the watched paths before and after, so a regeneration that changes a committed file is seen without git history.

## Fails when

Fails when the script exits non-zero. With `mustNotChange`, fails when it regenerated any watched file: the committed output is stale. Never warns. When the package has no such script, `whenMissing: "fail"` fails (`Build`). The default passes and says the check does not apply (`ReadmeExample`, `Schema`, the rest).

## Passes when

None of the conditions above holds.

## Exceptions

None; the script owns its own rules (a size budget, a schema generator).

## Runs where

Where each runs is set in `checks/standard.ts`. All six run in the consumer `contract` job and both git hooks. None runs in IPC's own self-contract, which has no build and no library surface.

## Run it alone

```sh
npx internal-package-contract --checks ReadmeExample
```

**Next:** [Customizing](../customizing.md).
