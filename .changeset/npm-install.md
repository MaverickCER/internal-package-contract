---
"@maverickcer/internal-package-contract": minor
---

The package installs from npm: `npx @maverickcer/internal-package-contract init`, and `@maverickcer/internal-package-contract@^<version>` as
the devDependency `init` writes. A GitHub tag dependency works as before.

For an install from npm, `init`, `sync` and `upgrade` pin each workflow that calls a reusable workflow of this
repository to the commit of the release's tag. They read it with `git ls-remote`, so git must reach github.com.
`PinConsistency` checks such a package offline: every pin is the same full commit, with the comment
`v<installed version>`.

To move a package pinned to a tag: run `npm install --save-dev @maverickcer/internal-package-contract@^<version>`, then
`npx internal-package-contract upgrade v<version>`.
