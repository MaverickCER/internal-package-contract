# Security and supply chain

For a maintainer or reviewer who wants the supply-chain posture and the Socket setup.

[SECURITY.md](../SECURITY.md) says how to report a vulnerability and lists the dependency remediation time frames
`SecurityDeps` enforces. The ASVS map covers this repository's own code: the checks, the scripts and the files it
copies into a package. `specs/asvs.json` holds one row per OWASP ASVS 5.0 requirement, and `npm run asvs:render`
writes the map file, the host list and the block in the [README](../README.md#security-and-supply-chain) from it. `test/asvs-map.test.ts` fails when they differ.

## Contributor setup: Socket.dev

`SecuritySocket` warns when no API key is available. It fails on a rejected token, a network error, a rate
limit or a missing `socket` CLI (`checks/security-socket.ts`; `test/security-socket.test.ts`). In CI the
contract runs `--strict`, so the warning fails there unless `environment.json` records
`environment:SecuritySocket:no-key`. `init` writes that record with a 90-day expiry. A new package is therefore
green on day one and decides about a token before the record lapses.

- **On your machine:** `npm install --global @socketsecurity/cli`, then `socket login`; confirm with
  `socket config list` that `apiToken` is set.
- **In GitHub Actions:** create a Socket API token (socket.dev > Settings > API Tokens, permission
  `packages:list`). Add it as the secret `SOCKET_SECURITY_API_KEY`. Map it under `env:` on the step that runs
  the contract (the scaffolded `contract.yml` does).

`SOCKET_SECURITY_API_KEY` is read only by the `socket` CLI while the contract runs; shipped code never reads it.
Each scan spends Socket API quota, so it is spent sparingly (`scripts/contract-phases.mjs`,
`scripts/socket-score-cache.mjs`):

- **It runs last.** Every other check runs first; the scan happens only if all of them passed. A failing run
  prints `[SKIPPED] SecuritySocket` and costs nothing.
- **It is cached.** Socket scores a published version, so the result depends on `<package>@<version>` only. A
  successful score is kept for 24 hours; failures are never cached. `IPC_SOCKET_CACHE_DIR` moves the cache,
  `IPC_SOCKET_CACHE_TTL_HOURS` changes the lifetime, `IPC_SOCKET_CACHE=off` disables it. CI persists no cache: a
  cache written by a workflow that runs pull-request code can be poisoned, so the scaffolded workflows use none.

**Next:** [CI](ci.md).
