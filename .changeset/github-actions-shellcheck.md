---
"@maverickcer/internal-package-contract": minor
---

`GithubActions` finds shellcheck and hands actionlint its path, so the shell in `run:` steps is always linted. With no
shellcheck it fails and names an install command per OS; package.json
`"internal-package-contract"."githubActions"."shellcheck"` names a binary outside `PATH`, or `"skip"` to run without
shell lint, which the result records. `SHELLCHECK_OPTS` and `XDG_CONFIG_HOME` are handed on.
