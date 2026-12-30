# INTERNAL_PACKAGE_CONTRACT.GITHUB_API_FAILED

Code: `INTERNAL_PACKAGE_CONTRACT.GITHUB_API_FAILED`

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| Category   | network                                     |
| Level      | warning                                     |
| Message    | GitHub did not answer the request.          |
| Message id | internal_package_contract.github_api_failed |
| Retry      | unknown                                     |

## What the reader can do

Check that `gh` is signed in and that github.com is reachable, then run the command again. (check-connection)

## What the developer does

Run `gh api <path>` from the same shell to see GitHub's own reply. A repository that is private, renamed or missing returns the same failure as an outage. Calls stop at their time limit, so a slow network reports as this error; retry from a better connection.
