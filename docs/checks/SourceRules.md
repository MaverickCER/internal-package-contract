<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SourceRules

For a maintainer whose `contract` run reports `SourceRules` and wants to know what it reads and why it fails.

The library's source passes the rules this standard does not let a package drop, whatever its own ESLint config says. `Lint` runs the package's config, and a config that leaves out the baseline, or the block that reads types, passes `Lint` with nothing said.

## Reads

Every JavaScript and TypeScript file under `src/`, apart from declarations, tests (`*.test.*`, `*.spec.*`, `__tests__/`), stories and fixtures (`scripts/eslint/source-rules.mjs`). The rules: - no network connection (`ipc/no-network`), no MD5 or SHA-1 (`ipc/no-weak-hash`), and no import of a package's documentation (`ipc/no-documentation-import`); - no promise dropped or misused (`no-floating-promises`, `no-misused-promises`, `await-thenable`, `return-await`); - no plain mistake: a `switch` that misses a case, a numeric sort with no comparison, a loop that never runs twice, and the others in `eslint-typed.mjs` and `scripts/eslint/logic-rules.mjs`.

## Fails when

Fails on each finding, naming the file, the line and the rule. Fails on a file it cannot read, such as one no tsconfig includes, and on a comment that sets a rule (`eslint <rule>: off`). Fails when `src/` holds no file to read.

## Passes when

Passes a package with no `src/` folder, and says so.

## Exceptions

An `eslint-disable` comment where the code is, with its reason, which `Suppressions` reads back. A file whose purpose is the exception, such as an HTTP adapter, carries one at its top.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this package has no `src/`, and its own ESLint config holds the same rules.

## Limits and examples

The rules that read types run on the TypeScript files of a package with a `tsconfig.json`.

A rule sees one file at a time. What a dependency does, a name worked out at run time, and a mistake that is valid code are for `BundledDependencies`, `SecuritySocket`, `Tests` and `Mutation`. `void promise` counts as handled: it says the drop is meant.

## Run it alone

```sh
npx internal-package-contract --checks SourceRules
```

**Next:** [Customizing](../customizing.md).
