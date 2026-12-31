<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# GitHygiene

For a maintainer whose `contract` run reports `GitHygiene` and wants to know what it reads and why it fails.

The repository is publishable. Nothing tracked that must not be, nothing imported that is not tracked, and a `package.json` that scopes what ships.

## Reads

Whether this is a git repository, every tracked path, and tracked files holding a merge-conflict marker. Also the imports of tracked source that resolve only to an untracked file. Also the text of `.gitignore`, and whether `.gitattributes`, `.editorconfig` and `.nvmrc` exist. Also which of `private`, `files`, `license`, `repository`, `engines.node` and `type` package.json carries.

## Fails when

Fails when this is not a git repository, or when there is no `.gitignore`. Fails on a tracked path that is build output, `node_modules`, coverage, reports, `.stryker-tmp`, a log or a tarball. Fails on a tracked file holding a conflict marker, and on an import that resolves only to an untracked file. Fails when a non-private package has no `files` array. Warns, never fails, when `.gitignore` omits an essential. Warns when `.gitattributes`, `.editorconfig` or `.nvmrc` is missing. Warns when package.json lacks `license`, `repository` (non-private only), `engines.node` or `type`.

## Passes when

None of the conditions above holds.

## Exceptions

None. `internal-package-contract init` scaffolds the missing files.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks GitHygiene
```

**Next:** [Customizing](../customizing.md).
