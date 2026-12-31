# INTERNAL_PACKAGE_CONTRACT.UNEXPECTED_ERROR

Code: `INTERNAL_PACKAGE_CONTRACT.UNEXPECTED_ERROR`

| Field      | Value                                               |
| ---------- | --------------------------------------------------- |
| Category   | runtime                                             |
| Level      | error                                               |
| Message    | The command stopped on an error it does not handle. |
| Message id | internal_package_contract.unexpected_error          |
| Retry      | unknown                                             |

## What the reader can do

Run the same command again. If it stops the same way, report it with the output above. (contact-support)

## What the developer does

Read the stack printed with the error and report it at the repository's issue tracker with the output and the command. Secret values from the environment are redacted from that output. Each error that can happen on purpose has its own code; this one marks a defect, so add a code and a test for the case once it is understood.
