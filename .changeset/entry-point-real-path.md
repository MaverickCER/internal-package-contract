---
"@maverickcer/internal-package-contract": patch
---

Every script decides whether it was started as a program by comparing real paths (`scripts/entry-point.mjs`), so
through a symlinked install (an npm workspace, `npm link`, a `file:` dependency, pnpm) it runs instead of doing
nothing and exiting 0. A test fails on any script that compares the started path with its own as written.
