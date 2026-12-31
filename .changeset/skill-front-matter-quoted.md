---
"@maverickcer/internal-package-contract": patch
---

The agent skill manual writes its `name` and `description` front matter as quoted YAML strings, so a description
that starts with `@` or a quote, or holds `: `, ` #` or a line break, reads back exactly, and TypeDoc reads
`skills/**/SKILL.md` without "Plain value cannot start with reserved character @". Run
`npx internal-package-contract skill` to write the manual again.
