<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# BuiltChunks

For a maintainer whose `contract` run reports `BuiltChunks` and wants to know what it reads and why it fails.

An app that loads several of the package's entries carries each function and class once.

## Reads

Package.json `exports` (or `main`), the built files they reach by relative imports, and `.repo-contract/built-chunks.json` when it exists, through `scripts/check-built-chunks.mjs`. It judges each set of conditions the exports offer, resolved as Node resolves them, so a `workerd` build and a `node` build are never compared with each other.

## Fails when

Fails on a top-level function or class of more than 200 characters that two files one app loads both define, a bundler's renamed copy included. A copy costs bundle size, and a class built twice is two classes, so `instanceof` fails between them. Fails on a configuration it cannot use, and on a package.json that is not JSON. Fails when an export points at a built file that does not exist: build first. Never warns.

## Passes when

Passes when no export points at built code (`.js`, `.mjs`, `.cjs`): nothing built ships.

## Exceptions

`upstream` records a copy inside a bundled dependency, which only its maintainers can remove: `{ "upstream": [{ "name", "dependency", "reason", "link"?, "review": "YYYY-MM-DD" }] }`. A finding with a recorded name is reported as recorded and does not fail. Records match by name alone, so a record also covers a copy of the package's own that has the same name. A record fails when its name is no longer found, when its review day has passed or is more than `REVIEW_MAX_DAYS` days ahead (the 90-day patch frame UpdateFrames uses), when its name, dependency or reason is empty, or when it has a key a record does not take.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It runs after `Build`. IPC's own self-contract leaves it out: this package has no `dist/`.

## Limits and examples

Skips a repeated helper the bundler writes into every chunk by design, and counts the copies it skipped in the result: rollup's `_interopNamespace`, `_interopNamespaceDefault`, `_interopNamespaceDefaultOnly`, `_interopDefault` and `_interopDefaultCompat`, and esbuild's `__toESM`, `__toCommonJS`, `__copyProps`, `__export`, `__reExport`, `__commonJS` and `__esm`. No setting removes those copies. A package function given one of those names is skipped too: the names are the bundlers' own, so the check accepts that trade.

Configuration: `.repo-contract/built-chunks.json`. `{ "apart": [["./docs", "./cli"]] }` names groups of exports built in their own pass, such as a command-line tool. Each group is judged on its own, and the other exports together. Build every other entry an app bundles in one pass with code splitting on for every format.

## Run it alone

```sh
npx internal-package-contract --checks BuiltChunks
```

**Next:** [Customizing](../customizing.md).
