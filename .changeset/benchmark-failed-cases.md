---
"@maverickcer/internal-package-contract": minor
---

Breaking: `run-suite.mjs`, the command behind every package's `npm run benchmark`, now exits 1 when any benchmark
case failed. Before, a case whose setup or run threw was recorded as `status: "failed"` and the run still exited 0, so
a benchmark job passed with cases that measured nothing. Now each failed case is named on stderr (its id, then the
error) and nothing is written. To keep partial results, pass `--allow-failed`. The results are then written, and
`metadata.allowFailed: true` marks them as partial.
