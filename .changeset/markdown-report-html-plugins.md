---
"@maverickcer/internal-package-contract": patch
---

The Markdown API report (`typedoc --options typedoc.markdown.json`) builds with the bundled chain. It leaves out the
plugins that work on TypeDoc's HTML pages, `typedoc-a11y-landmarks` and `typedoc-a11y-search-label`: the landmarks
plugin stopped the report on its first page ("cannot find the content and navigation containers of TypeDoc's default
layout"). It keeps `typedoc-legal-notice`, which works on the comments, and every plugin of the package's own.
`TypeDocConfig` does not ask the Markdown report's configuration for the two HTML-only plugins.

Nothing to move: a `typedoc.markdown.json` equal to the template's builds as it is.
