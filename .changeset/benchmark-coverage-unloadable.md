---
"@maverickcer/internal-package-contract": minor
---

Breaking: `BenchmarkCoverage` fails when a `benchmarks/<name>/suite.mjs` cannot be loaded, for example because
`defineSuite` refuses it. Before, such a suite was read from its committed `results.json` instead, so a suite that no
longer loads passed. A package with no API also passed without loading its suites. Now every `suite.mjs` is loaded in
every case, and each one that fails is reported with the whole error, including each problem `defineSuite` lists. A
folder with a `results.json` and no `suite.mjs` is still read from its results.
