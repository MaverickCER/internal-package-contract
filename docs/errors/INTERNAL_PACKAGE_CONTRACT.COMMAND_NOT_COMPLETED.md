# INTERNAL_PACKAGE_CONTRACT.COMMAND_NOT_COMPLETED

Code: `INTERNAL_PACKAGE_CONTRACT.COMMAND_NOT_COMPLETED`

| Field      | Value                                           |
| ---------- | ----------------------------------------------- |
| Category   | unavailable                                     |
| Level      | warning                                         |
| Message    | A command did not run to the end.               |
| Message id | internal_package_contract.command_not_completed |
| Retry      | unknown                                         |

## What the reader can do

Check that the command is installed and on PATH and that the network answers, then run it again. (retry)

## What the developer does

The command could not start, or it ran past the step's time limit and was stopped. Run it by hand to see which. Install it or fix PATH for the first; use a faster network or run the step by hand for the second. Run long steps from CI, where the network and the tools are the same each time.
