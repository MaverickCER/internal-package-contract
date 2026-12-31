---
"@maverickcer/internal-package-contract": minor
---

`BuiltChunks`, a standard check: an app that loads several of a package's entries carries each function and class
once. For each set of conditions the `exports` offer, resolved as Node resolves them, it follows the built files'
relative imports. It fails on a function or class of more than 200 characters that two of those files define, a
bundler's renamed copy included. A copy costs bundle size, and a class built twice breaks `instanceof` between the
copies. An export that points at a built file that does not exist fails with the files to build. The helpers a
bundler writes into every chunk by design (rollup's `_interopNamespace`, `_interopNamespaceDefault`,
`_interopNamespaceDefaultOnly`, `_interopDefault` and `_interopDefaultCompat`; esbuild's `__toESM`, `__toCommonJS`,
`__copyProps`, `__export`, `__reExport`, `__commonJS` and `__esm`) are skipped, and the result counts the copies it
skipped; a package function given one of those names is skipped too.

To move:

- In `tsup.config.ts`, build every entry an app bundles in one config with `splitting: true`, then run
  `npm run build`. The package template already does.
- A helper copied by hand into two source files needs one shared source file.
- Name an entry built in its own pass, such as a command-line tool, in `.repo-contract/built-chunks.json` as
  `{ "apart": [["./cli"]] }`.
- A copy inside a bundled dependency, which only its maintainers can remove, is recorded in the same file. `link`
  is optional:

  ```json
  {
    "upstream": [
      {
        "name": "stableId",
        "dependency": "@tanstack/charts",
        "reason": "...",
        "link": "...",
        "review": "YYYY-MM-DD"
      }
    ]
  }
  ```

  The record fails once its name is no longer found, once the review day passes, when the review day is more than
  90 days ahead, when its name, dependency or reason is empty, or when it has a key a record does not take.
  Records match by name alone, so a record also covers a copy of the package's own that has the same name.
