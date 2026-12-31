# INTERNAL_PACKAGE_CONTRACT.GIT_REF_NOT_FOUND

Code: `INTERNAL_PACKAGE_CONTRACT.GIT_REF_NOT_FOUND`

| Field      | Value                                               |
| ---------- | --------------------------------------------------- |
| Category   | not-found                                           |
| Level      | info                                                |
| Message    | The branch or commit to compare with was not found. |
| Message id | internal_package_contract.git_ref_not_found         |
| Retry      | false                                               |

## What the reader can do

Fetch the base branch (for example `git fetch origin main`) or name a base with `--base <ref>`, then run the command again. (fix-input)

## What the developer does

Fetch the base branch, or pass `--base <ref>` with a ref that exists. In CI, fetch the base with enough history (`fetch-depth: 0`, or a fetch of the base branch). A fresh clone has no `origin/main` until it is fetched.
