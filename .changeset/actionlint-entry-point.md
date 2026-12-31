---
"@maverickcer/internal-package-contract": minor
---

The verified actionlint runner is a public entry point, `@maverickcer/internal-package-contract/actionlint`: run it,
or call `runActionlint(env, args)`, to lint workflows the `GithubActions` check does not read. The arguments go to actionlint
unchanged, its exit code comes back, and the binary's SHA-256 is checked against the pinned one before every run.
