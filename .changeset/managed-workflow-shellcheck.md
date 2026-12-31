---
"@maverickcer/internal-package-contract": patch
---

The MongoDB step of the synced `contract.yml` passes shellcheck: its wait loop no longer keeps an unused `attempt`
variable (SC2034), and it reads `mongosh`'s answer from a here-string instead of a pipe, so `grep -q` stopping early
cannot fail the check under `pipefail` (SC2337). A package's `GithubActions` check passes on the synced file again.
To move: run `npx internal-package-contract sync`.
