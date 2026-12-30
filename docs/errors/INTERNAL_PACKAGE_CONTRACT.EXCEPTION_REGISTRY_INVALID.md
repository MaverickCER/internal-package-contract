# INTERNAL_PACKAGE_CONTRACT.EXCEPTION_REGISTRY_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.EXCEPTION_REGISTRY_INVALID`

| Field      | Value                                                       |
| ---------- | ----------------------------------------------------------- |
| Category   | configuration                                               |
| Level      | info                                                        |
| Message    | An exception registry under `.repo-contract/` is not valid. |
| Message id | internal_package_contract.exception_registry_invalid        |
| Retry      | false                                                       |

## What the reader can do

Open the file the message names and fix each record it lists, or delete the file if the check writes it again. (fix-input)

## What the developer does

Fix every record the message lists: each needs its fields, a reason and a valid date, and its id must match the id derived from its content. The check fails on a registry it cannot load, since it cannot tell what is accepted. Add records through the check's own output, which prints the record to paste, and leave the id as printed.
