---
"@maverickcer/internal-package-contract": patch
---

`skill` writes each name and signature in `references/api.md` as one code span, with a fence longer than any backtick
run inside. So a template-literal type such as `` `custom:${string}` `` stays one span and passes DocsMarkdown
(MD038). To move: run `skill` again.
