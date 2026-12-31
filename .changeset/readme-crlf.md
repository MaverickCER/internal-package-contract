---
"@maverickcer/internal-package-contract": patch
---

`Readme` reads a README with CRLF line endings as it reads one with LF. A README checked out on Windows without a
`.gitattributes` rule had no heading it could find, so every required section was reported missing.
