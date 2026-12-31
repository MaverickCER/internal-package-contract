# INTERNAL_PACKAGE_CONTRACT.RELEASE_NOT_FOUND

Code: `INTERNAL_PACKAGE_CONTRACT.RELEASE_NOT_FOUND`

| Field      | Value                                              |
| ---------- | -------------------------------------------------- |
| Category   | not-found                                          |
| Level      | info                                               |
| Message    | No release of internal-package-contract was found. |
| Message id | internal_package_contract.release_not_found        |
| Retry      | unknown                                            |

## What the reader can do

Pass the release tag with `--tag vX.Y.Z` and run the command again. (fix-input)

## What the developer does

Pass `--tag vX.Y.Z` with a tag that exists in the source repository. The lookup lists the tags with git, so it also fails when git cannot reach GitHub. Pin the tag in package.json after the first run, so later commands need no lookup.
