---
"@maverickcer/internal-package-contract": minor
---

`DocsLinks` checks a link to the package's own GitHub repository or Pages site against the local tree instead of
requesting it: the file or folder must be one git tracks, a `#L` anchor a line the file has, a Pages link a page in
the built site. An own-repository link the tree cannot answer (releases, a badge, the repository root, a Pages file
git ignores and the built site lacks) is requested; when it does not answer, the result is "not verified" with code
`own-repository`, a fail only in a release run.
