# INTERNAL_PACKAGE_CONTRACT.COMMAND_FAILED

Code: `INTERNAL_PACKAGE_CONTRACT.COMMAND_FAILED`

| Field      | Value                                              |
| ---------- | -------------------------------------------------- |
| Category   | runtime                                            |
| Level      | info                                               |
| Message    | A command that this one runs exited with an error. |
| Message id | internal_package_contract.command_failed           |
| Retry      | false                                              |

## What the reader can do

Read the output the failed command printed above this message, fix what it reports, then run the command again. (fix-input)

## What the developer does

Run the failed command by itself (the message names it) and fix its own error. `init` and `upgrade` stop at the first failing step and commit nothing; `git restore .` undoes the run. Keep the package's install, build and test scripts passing on a clean checkout, so a step never fails for a reason that was already there.
