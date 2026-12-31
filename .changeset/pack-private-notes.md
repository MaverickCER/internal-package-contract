---
"@maverickcer/internal-package-contract": minor
---

`Packaging` fails when the tarball would publish `TODO.md` or `BACKLOG.md` at any depth, and names each file with
the fix: list only what ships in package.json `files`, or add the file to `.npmignore`.
