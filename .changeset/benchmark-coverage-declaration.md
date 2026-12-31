---
"@maverickcer/internal-package-contract": patch
---

`BenchmarkCoverage` judges each suite from its own `suite.mjs` declaration. A suite's options count as accounted for as
soon as it declares them, before its results are measured again. A package whose first figures CI has not made yet
gets real findings.

Committed results are read only when the suite cannot be loaded; a suite with neither is reported with its error. A
suite that imports its package by name loads the working tree's build, never an older copy in the root's
`node_modules`.

Loading a suite stops after 30 seconds and is reported as a finding, so a suite that never settles cannot hang the
contract. Output a suite or its package prints while it loads is kept apart from the reading. Nothing to move.
