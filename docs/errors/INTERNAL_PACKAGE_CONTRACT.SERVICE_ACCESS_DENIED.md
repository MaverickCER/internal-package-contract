# INTERNAL_PACKAGE_CONTRACT.SERVICE_ACCESS_DENIED

Code: `INTERNAL_PACKAGE_CONTRACT.SERVICE_ACCESS_DENIED`

| Field      | Value                                                          |
| ---------- | -------------------------------------------------------------- |
| Category   | authorization                                                  |
| Level      | warning                                                        |
| Message    | The signed-in account may not read what the command asked for. |
| Message id | internal_package_contract.service_access_denied                |
| Retry      | false                                                          |

## What the reader can do

Use an account or token with read access to this repository, then run the command again. (use-another-method)

## What the developer does

Give the account or token the read scope the message names (for code scanning alerts: `security-events: read`). Use a token scoped to this one repository, so denied access shows up as a missing permission and not as a missing repository.
