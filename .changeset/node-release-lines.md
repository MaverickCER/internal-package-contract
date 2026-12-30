---
"@maverickcer/internal-package-contract": minor
---

The CI matrix follows the Node.js release schedule. Every line in Active LTS or Maintenance blocks a merge: 22, 24
and 26 on 2026-12-23. The advisory `verify-current` job previews the Current line when there is one. The
scaffolded `contract.yml` gains a `node-26` job in `required.needs`, and this repository's own CI runs its suite on
26 as well.

`runtime/ci-jobs.ts` records the schedule with the day it was read and the hash of the source. `listNodeLines()`
sorts the lines for a day. `auditNodeLines()` names each supported line, from `engines.node` up, that no gate job
runs. The managed `ci-jobs-test` runs it against `ci.yml`. To adopt, add `26.x` to the test matrix, or set
`"ciJobs": { "nodeLines": false }` for a package that does not run on Node.js.
