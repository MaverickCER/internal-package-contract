---
"@maverickcer/internal-package-contract": patch
---

`generate` writes the same bytes on every machine for the same inputs. A region takes the line ending its document
already has (LF unless the document's first line break is CRLF), and a whole generated file is always LF, whatever
`endOfLine` the package's Prettier settings name. A checkout with CRLF line endings no longer makes
`GeneratedRegions` report a region as stale.
