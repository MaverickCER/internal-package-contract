---
"@maverickcer/internal-package-contract": patch
---

These work on Windows now:

- `update-baseline`, and `release-files`, which runs it, no longer stop with an error about the path of their own script.
- `TypeDocConfig` names a `typedoc.json` that is not JSON instead of crashing on it, and prints every path with `/`.
- `BenchmarkCoverage` prints why a suite could not load without a stray line end.
- `describeKit` writes its record when the test file is on another drive than the package.
