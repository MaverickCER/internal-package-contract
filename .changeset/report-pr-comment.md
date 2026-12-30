---
"@maverickcer/internal-package-contract": minor
---

`report` now says what the last contract run found about the public API and the command-line surface, how benchmark medians and bundle sizes moved against the base, and which managed files the change touches. `report --comment --pr <number>` posts it as one pull request comment and updates that comment in place; `--dry-run` prints the request and sends nothing.
