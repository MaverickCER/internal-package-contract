# INTERNAL_PACKAGE_CONTRACT.ARGUMENT_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.ARGUMENT_INVALID`

| Field      | Value                                                               |
| ---------- | ------------------------------------------------------------------- |
| Category   | validation                                                          |
| Level      | info                                                                |
| Message    | A command-line argument is missing, unknown, repeated or not valid. |
| Message id | internal_package_contract.argument_invalid                          |
| Retry      | false                                                               |

## What the reader can do

Read the usage text printed with the error, correct the argument, and run the command again. (fix-input)

## What the developer does

Pass the arguments the command's usage text lists. Each message names the argument and what it needs: a value, one of two exclusive flags, a release tag such as v0.12.0, a check name from the declared list. Keep the commands in package scripts so one reviewed line holds the arguments.
