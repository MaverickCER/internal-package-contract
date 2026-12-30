<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Duplication

For a maintainer whose `contract` run reports `Duplication` and wants to know what it reads and why it fails.

Copied code stays within a share of `src/`, as jscpd measures it.

## Reads

`src/`, which IPC's own self-contract retargets at `checks/`, `scripts/` and `bin/`, through jscpd. Its JSON report lands in `reports/jscpd/jscpd-report.json`. Only the code that ships is measured: Markdown, tests and stories kept beside the code (DUPLICATION_IGNORE) are left out, since a test that repeats another test's setup is not copied product code.

## Fails when

Fails when the duplicated percentage exceeds DUPLICATION_MAX_PERCENTAGE (0.75). Fails when jscpd wrote no report or no total, and when it read 0 files. Never warns. A pass still lists every block found. The budget is a share, not zero: a small, tested helper is sometimes cheaper copied than shared across a bundling boundary.

## Passes when

None of the conditions above holds.

## Exceptions

None in a registry. A deliberate copy is wrapped in `// jscpd:ignore-start` and `// jscpd:ignore-end`, which jscpd honours and `Suppressions` reads back.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks Duplication
```

**Next:** [Customizing](../customizing.md).
