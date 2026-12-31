# INTERNAL_PACKAGE_CONTRACT.COMMAND_TIMED_OUT

Code: `INTERNAL_PACKAGE_CONTRACT.COMMAND_TIMED_OUT`

| Field      | Value                                           |
| ---------- | ----------------------------------------------- |
| Category   | timeout                                         |
| Level      | warning                                         |
| Message    | A check ran for its time limit and was stopped. |
| Message id | internal_package_contract.command_timed_out     |
| Retry      | true                                            |

## What the reader can do

Check that this machine can reach the service the check calls, then run the check again. (retry-later)

## What the developer does

Check the network path to the service the check calls, then run the check again. A package that needs a longer limit sets a larger `timeoutMs` with `createCheckWithEvidence`. A check stopped at its limit says nothing about the code, so it warns locally and fails under `--strict` until an environment exception records it.
