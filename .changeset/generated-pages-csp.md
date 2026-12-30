---
"@maverickcer/internal-package-contract": patch
---

The generated landing page and one-page brief set a Content-Security-Policy and a `no-referrer` referrer policy in
`<meta>` tags. The landing page's policy allows its own files and its inline theme script, by hash. The brief runs no
script. The benchmark history page sets the same two policies, allowing its own inline style by hash. It links a commit or
pull request only under an `https` repository URL, with each part encoded, links its readme only at an `https` or
relative URL, and escapes `'` in the text it writes.

Nothing to move: run `npm run docs` to regenerate the pages.
