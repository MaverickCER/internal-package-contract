---
"@maverickcer/internal-package-contract": minor
---

A contract run writes its report as SARIF 2.1.0 (`reports/contract/report.sarif`) and JUnit XML
(`reports/contract/junit.xml`), and `--format json|sarif|junit` prints one of them on stdout. Each failing or
degraded check is a SARIF result at level `error`, with a location where its rationale names `path:line`. JUnit has
one testcase per check, with `failure` for a failure and `skipped` for a skip. The package also ships a JSON Schema
2020-12 file for every file it reads under `.repo-contract/`, as `@maverickcer/internal-package-contract/schemas/<name>.schema.json`.
To use them: run `npx internal-package-contract --format sarif`, or point your editor's JSON settings at a schema.
