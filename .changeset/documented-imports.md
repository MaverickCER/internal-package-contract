---
"@maverickcer/internal-package-contract": minor
---

New standard check, `DocumentedImports`: every import of the package's own name that its documentation shows must
resolve through package.json "exports". It reads doc comments in code, Markdown documents (code fences included) and
unreleased changesets, and only the fenced code of MIGRATING.md and ADRs. A fence marked `before` (` ```ts before `) shows the
code a migration moves away from: MIGRATING.md and ADRs skip it, and it fails anywhere else. A failure names the file, the line and the
missing key or condition. A private package, or one with no name, passes.
