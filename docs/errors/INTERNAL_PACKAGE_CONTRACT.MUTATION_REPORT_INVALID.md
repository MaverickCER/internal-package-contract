# INTERNAL_PACKAGE_CONTRACT.MUTATION_REPORT_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.MUTATION_REPORT_INVALID`

| Field      | Value                                             |
| ---------- | ------------------------------------------------- |
| Category   | integrity                                         |
| Level      | warning                                           |
| Message    | The mutation report cannot be used as evidence.   |
| Message id | internal_package_contract.mutation_report_invalid |
| Retry      | false                                             |

## What the reader can do

Run the mutation suite on this checkout so it writes a fresh report, then run the command again. (retry)

## What the developer does

Run the mutation suite on this checkout, or build the report from the same plan and files. A report is accepted only when it has the report's shape, covers the files the plan mutates, and was made from the text in this checkout. A badge is never written from a missing report.
