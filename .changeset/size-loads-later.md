---
"@maverickcer/internal-package-contract": patch
---

`internal-package-contract tool size` holds each entry to what an app's production build ships when it imports
only that entry: the entry and every chunk its static imports reach, bundled on its own, minified as size-limit
minifies, each file gzipped on its own. Code it loads later through `import()` is reported on its own line ("…B
more in N files loaded later through import()") and in `lazyGzipBytes` and `lazyFiles` of the `--json` output,
and is not held to the budget. Budgets set against the entry file alone can now fail: measure again and set each
budget from the new figure.
