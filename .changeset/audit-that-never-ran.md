---
"@maverickcer/internal-package-contract": minor
---

`SecurityDeps` and `SecurityDevDeps` fail when npm did not check the advisories. Before, an audit that asked nobody
passed with "0 findings" in three cases:

- npm could not reach the registry: it answers with an error message in place of a report;
- npm's `offline` setting was on: it answers with an empty report that looks complete;
- `NODE_ENV=production` or npm's `omit` setting was on: the audit of the whole tree left the development packages out.

The checks now pass npm the settings the audit needs, and say what npm answered when there is no report to judge.
