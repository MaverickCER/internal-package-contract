# INTERNAL_PACKAGE_CONTRACT.CHECK_NOT_EVALUATED

Code: `INTERNAL_PACKAGE_CONTRACT.CHECK_NOT_EVALUATED`

| Field      | Value                                                  |
| ---------- | ------------------------------------------------------ |
| Category   | unavailable                                            |
| Level      | info                                                   |
| Message    | A check could not look at its subject on this machine. |
| Message id | internal_package_contract.check_not_evaluated          |
| Retry      | unknown                                                |

## What the reader can do

Do what the message says to enable the check here, or accept the gap in `.repo-contract/exceptions/environment.json`. (fix-input)

## What the developer does

Enable the check (install the browser, sign in to gh, fetch the base branch, set the Socket key) or add a record `environment:<Check>:<code>` to `.repo-contract/exceptions/environment.json` with its reason and an expiry. The check warns locally and fails under `--strict` until a record accepts it. Keep each record's expiry short, so an accepted gap is looked at again.
