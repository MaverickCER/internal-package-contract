---
"@maverickcer/internal-package-contract": patch
---

`dependency-pin-sync.yml` with `add-changeset: true` writes its changeset for a scoped dependency too. Before, the slash
in the name pointed the file at a folder that does not exist, and the step failed.

Nothing to move.
