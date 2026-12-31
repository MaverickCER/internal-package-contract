---
"@maverickcer/internal-package-contract": patch
---

Each reusable workflow this package hosts (`api-baseline-sync.yml`, `benchmark-pr.yml`, `benchmark-record.yml`,
`dependency-pin-sync.yml`, `deploy-pages-typedoc.yml`, `release-npm-changesets.yml`) sets read-only permissions at
the top, and each job declares what it writes. A calling job grants what it granted before; no job gains
or loses a permission. OpenSSF Scorecard's Token-Permissions check reads the top-level setting.
