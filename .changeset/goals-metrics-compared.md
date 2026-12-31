---
"@maverickcer/internal-package-contract": patch
---

`docs/goals.md` lists each goal of the standard with how it is measured, its baseline and its date, and `docs/compared.md` sets the standard beside the tools people use instead, each row with the page it was read from. A weekly workflow, `metrics.yml`, appends the measurable figures (check counts, exceptions in force, first-try CI rate, release downloads) to `benchmarks/history/metrics.jsonl`. The package keywords now include `release-checks`, `typescript-package-template`, `ci-standard` and `api-baseline`. Consumers need no change.
