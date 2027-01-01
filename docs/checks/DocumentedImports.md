<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DocumentedImports

For a maintainer whose `contract` run reports `DocumentedImports` and wants to know what it reads and why it fails.

Every import of the package's own name that its documentation shows resolves through package.json "exports". An example that names a subpath the package does not export fails for every reader who copies it.

## Reads

Package.json, and the files git tracks. In a JavaScript or TypeScript file, the lines of its doc comments; in a Markdown file, every line, code fences included (`.changeset/*.md` among them); in MIGRATING.md and an ADR (under `specs/adr/` or a `decisions/` folder), only fenced code, apart from a fence whose info string has the word `before` (` ```ts before `): it shows the code a migration moves away from. Left out: CHANGELOG.md, `.changeset/README.md`, and anything under `node_modules`, `dist` or a `fixtures` folder. The forms read are `from "<spec>"` (`import … from`, `import type … from`, `export … from`, `export * from`), `import "<spec>"`, `import("<spec>")` and `require("<spec>")`, in any quote style (`scripts/documented-imports.mjs`).

## Fails when

Fails on an import whose subpath "exports" does not resolve, by Node's rules: an exact key, else the `*` pattern with the longest prefix; a null target is missing; a string "exports" is `.` alone, and so is no "exports". Fails when the key exists but has no target for the form: `require` needs a `require` or `default` condition, every other form an `import` or `default` one. Fails a `before` fence in any other Markdown file, where a reader would copy it. Each failure names the file, the line, and the missing key or condition. Fails when it read 0 files. Leaves out an import with a placeholder in angle brackets, such as `your-package/<subpath>`: it is read as standing for any subpath, so an export with that literal name is not checked.

## Passes when

Passes a package with no name, and a private one, naming why.

## Exceptions

None. Add the export, or change the import to one the package exports.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Run it alone

```sh
npx internal-package-contract --checks DocumentedImports
```

**Next:** [Customizing](../customizing.md).
