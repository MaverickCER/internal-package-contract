<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Crap

For a maintainer whose `contract` run reports `Crap` and wants to know what it reads and why it fails.

No function is both complex and poorly covered.

## Reads

`src/`, which IPC's own self-contract retargets at the trees its `scope.mjs` names, and `coverage/coverage-final.json`, which `Tests` wrote, through `@danibram/crap4ts`. crap4ts reads `.ts`, `.tsx`, `.js` and `.jsx` files and skips `.mjs`, `.cjs`, `.mts` and `.cts`, so functions in those files get no CRAP score; Coverage and Mutation judge them. The result names how many such files the scanned paths hold, when there are any. Its JSON goes to `reports/crap.json` rather than stdout: crap4ts exits before a large report drains through a pipe. `src/_ipc/**` is ignored: those managed copies are covered and mutation-tested in this repository. Declares `dependsOn: ["Coverage"]`.

## Fails when

Fails on a function above CRAP_THRESHOLD (30) or above MAX_COMPLEXITY (20). Fails on an unreadable score, and when no report was written although `Tests` passed. Warns, not evaluated, when `Tests` failed. Under `--scope affected` only functions in the affected sources are judged. With no affected test file it passes without measuring.

## Passes when

None of the conditions above holds.

## Exceptions

None. Split the function, or cover its branches.

## Runs where

Runs in the consumer `contract` job and in IPC's own self-contract. The pre-commit hook runs it narrowed; the pre-push hook skips it by name.

## Run it alone

```sh
npx internal-package-contract --checks Crap
```

**Next:** [Customizing](../customizing.md).
