---
"@maverickcer/internal-package-contract": minor
---

Every standard check that calls another service has a time limit:

- `BranchProtection`: 5 minutes.
- `GithubActions`, `SecurityDeps` and `SecurityDevDeps`: 10 minutes.
- `CodeScanning` and `PackedConsumer`: 15 minutes.
- `DocsLinks` and `SecuritySocket`: 30 minutes.

A check stopped at its limit degrades as `environment:<Check>:timeout`. That is a warning locally and a failure under
`--strict`, the CI default, until `.repo-contract/exceptions/environment.json` records why it is acceptable there. The
message says what to check and how to raise the limit.

The `init`, `upgrade`, `audit-pins` and `env` commands stop a git or `gh` query after 2 minutes and an install step
after 15, and report it as not finished.

To move: nothing for a normal run. A repository whose run needs longer sets a larger `timeoutMs` with `createCheckWithEvidence`
(docs/customizing.md, "Customizing a check").
