---
"@maverickcer/internal-package-contract": minor
---

`init --github --dry-run` reads the repository's rulesets and prints the request it would send, and sends nothing. `BranchProtection` now also fails a repository with no `CODEOWNERS` file in the root, `.github/` or `docs/`. To move: run `internal-package-contract init`, which scaffolds the file, or add one by hand.
