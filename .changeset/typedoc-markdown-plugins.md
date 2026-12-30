---
"@maverickcer/internal-package-contract": minor
---

The Markdown API report keeps the package's TypeDoc plugins. TypeDoc replaces a `plugin` list rather than adding to
it, so `./config/typedoc-markdown` dropped every plugin `typedoc.json` loaded, and the managed
`typedoc.markdown.json` failed IPC's own `TypeDocConfig`. The export is `config/typedoc-markdown.mjs`: it reads the
plugins `typedoc.json` loads, resolving a relative one as TypeDoc does, and adds `typedoc-plugin-markdown` last.
TypeDoc must run from the package's root, where `typedoc.json` is; otherwise it stops and says so. Run
`npm run docs:api:report` once and commit `docs/api-report/`.
