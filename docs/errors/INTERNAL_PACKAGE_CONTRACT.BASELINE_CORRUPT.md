# INTERNAL_PACKAGE_CONTRACT.BASELINE_CORRUPT

Code: `INTERNAL_PACKAGE_CONTRACT.BASELINE_CORRUPT`

| Field      | Value                                             |
| ---------- | ------------------------------------------------- |
| Category   | integrity                                         |
| Level      | info                                              |
| Message    | The committed API or surface baseline is damaged. |
| Message id | internal_package_contract.baseline_corrupt        |
| Retry      | false                                             |

## What the reader can do

Restore the baseline files from git, or regenerate them with `internal-package-contract update-baseline`. (fix-input)

## What the developer does

Restore `.repo-contract/api-contract/<target>/` and the surface baseline from a known-good commit, or run `internal-package-contract update-baseline` and review the diff. The checks read the baseline from git history on purpose and refuse a working-tree copy. Never edit a baseline file by hand: its recorded hashes fail on any edit.
