---
"@maverickcer/internal-package-contract": minor
---

`GithubActions` runs actionlint 1.7.12 from its GitHub release, verified: the archive's SHA-256 is checked against
the release's checksums file before it is unpacked, and the binary's before every run. A mismatch fails the check and
nothing is run. It replaces the `github-actionlint` wrapper, which ran the binary it downloaded unchecked and brought
`tar` 7 and `adm-zip` 0.5 to every consumer; `tar` 8 and `adm-zip` 0.6.1 unpack the archive. The run script gets only
what the check hands on from the env the consumer passes (`createGithubActionsCheck(env)`): `PATH` and system folders,
`ACTIONLINT_BIN`, `IPC_ACTIONLINT_CACHE`, and the proxy variables, which Node's fetch honors. The `init` scaffold adds
no `adm-zip` override.
