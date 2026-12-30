---
"@maverickcer/internal-package-contract": minor
---

`CODE_REVIEW.md` has a generated `review-checklist` region: the sixteen review questions, each with the checks that answer it. `generate` writes it, and `GeneratedRegions` fails when it is stale. To move: add `<!-- ipc:begin review-checklist -->` and `<!-- ipc:end review-checklist -->` to your `CODE_REVIEW.md`, then run `internal-package-contract generate`.
