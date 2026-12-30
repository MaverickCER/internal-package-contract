---
"@maverickcer/internal-package-contract": minor
---

`DocsLinks` fails on a `#fragment` that names no element of a page in the built site under `docs/`, with the fix:
point the link at the id the page has, or make the heading plain text. Off-site links and the README crawl are not
read for fragments.
