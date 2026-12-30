---
"@maverickcer/internal-package-contract": minor
---

`TypeDocConfig` asks a `projectDocuments` glob only for guides git tracks or would track, never a `TODO.md` or
`BACKLOG.md`, and fails when a glob covers a file git ignores or a local TODO or BACKLOG file, since TypeDoc would
publish it. The Markdown API report leaves out the project documents.
