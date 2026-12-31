---
"@maverickcer/internal-package-contract": minor
---

Breaking: `@maverickcer/internal-package-contract/logs` exports `createEvidenceLogHandler`, `createVerdictLogHandler`
and `createRepoContractLogs`, which are repo-contract's `onEvidenceSaveToRepoContractLogs`,
`onVerdictPrependRepoContractLogs` and `repoContractLogs`. The old names are not exported; MIGRATING.md lists the
renames. The constants and types keep their names.
