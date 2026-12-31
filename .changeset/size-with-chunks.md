---
"@maverickcer/internal-package-contract": minor
---

`tool size` measures each budgeted entry as an app's bundler ships it: bundled with every chunk it imports, every
export kept, tree-shaken, unminified, other packages left out. Each line says how many built files went into the
measure, and `--json` records it as `files`. A built file the bundler cannot read fails the check and is named. An
empty budget list fails, and so does an entry that is not `{ label, file, maxGzipBytes }` with non-empty strings and a
whole number of bytes above 0. The tool bundles with `esbuild`, a dependency of this package.

To move: run `size` after the bump. With code splitting an entry file holds little more than imports, so a budget set
from it undercounted. Set each budget from the new figure, with the reason in a comment in `ci/size-budgets.mjs`.
