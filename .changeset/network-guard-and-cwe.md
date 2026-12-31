---
"@maverickcer/internal-package-contract": minor
---

The checks that call the network share one guard (`scripts/network-guard.mjs`): `SecuritySocket`, `CodeScanning`,
`BranchProtection` and `DocsLinks`. It holds each host to a rate (calls at once and the gap between starts), waits out
an HTTP 429 or a spent GitHub quota (`Retry-After`, then `x-ratelimit-reset`, then a doubling backoff) and retries, and
stops a request that outlasts its time limit with an error that names the host and the next step. A call that has to
wait runs later; it is never skipped. Socket scores, code-scanning pages and checked links are kept for the UTC day in
`node_modules/.cache/internal-package-contract/` (directory 0700, files 0600, written to a temp file and renamed), so
parallel runs on one day share one request; a failed request is never kept, and CI never reads or writes the cache.
`IPC_NETWORK_CACHE=off` turns it off.

`SecurityDeps`, `SecurityDevDeps`, `SecuritySocket`, `CodeScanning` and `AmbientCapabilities` print a CWE id after the
subject and severity of a finding that maps to one: `CWE-1395` for an `npm audit` advisory, `CWE-1357` for a Socket
alert or a forbidden dependency, and the ids in a code-scanning rule's `external/cwe/cwe-<n>` tags. A finding with no
well-known class carries none.

To move: nothing. A tool that reads a finding line as text sees ` (CWE-<n>)` after the severity.
