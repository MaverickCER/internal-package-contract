---
"@maverickcer/internal-package-contract": minor
---

Suppression and CodeRabbit record ids end in the full SHA-256 digest, all 64 hex characters, so two different
findings cannot be made to share one. Records with the 12-hex ids of earlier releases keep working
(accept-and-rewrite): a short id that starts the full digest of the same finding matches it, and is rewritten to the
full id the next time the registry is written. `Suppressions` rewrites
`.repo-contract/exceptions/suppressions.json` itself and says so; `CodeRabbit` rewrites `coderabbit.json` when it
next reconciles. A 12-hex id that does not start the digest matches nothing.

To move: commit the rewritten registry files when a run changes them. No hand edits are needed.
