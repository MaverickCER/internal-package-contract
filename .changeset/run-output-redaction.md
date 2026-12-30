---
"@maverickcer/internal-package-contract": patch
---

A contract run writes no value, 8 characters or longer, of an environment variable whose name holds TOKEN, SECRET,
PASSWORD, PASSPHRASE, KEY, CREDENTIAL or AUTH. Every log under `reports/contract/logs/`, every report file, the
GitHub step summary and every console line has each such value replaced by `[redacted NAME]`. A secret held under
another name, or by a tool's own sign-in, is not recognised.
`GithubActions` runs with `GITHUB_TOKEN` blank: the download of the actionlint binary is public, and
`github-actionlint` would send the token on to any host its download URL redirects to. Socket score cache files are
written readable by their owner only.

Nothing to move.
