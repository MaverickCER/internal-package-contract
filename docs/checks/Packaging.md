<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Packaging

For a maintainer whose `contract` run reports `Packaging` and wants to know what it reads and why it fails.

The tarball npm would publish is laid out the way a consumer's tools expect.

## Reads

A tarball `scripts/run-publint.mjs` packs with `--ignore-scripts`; that script runs `publint` on it. The verdict is repo-contract's own `publint` preset's: a packaging error fails, and a warning or suggestion is reported. The same run fails a tarball that holds a private note, `TODO.md` or `BACKLOG.md` at any depth (`scripts/pack/private-notes.mjs`), and names each one with how to keep it out.

## Passes when

None of the conditions above holds.

## Exceptions

None.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

Runs after `Tests`, as `TypeResolution` does, so two packs never race. IPC's own self-contract does not run it; `repo-contract.config.ts` says why.

## Run it alone

```sh
npx internal-package-contract --checks Packaging
```

**Next:** [Customizing](../customizing.md).
