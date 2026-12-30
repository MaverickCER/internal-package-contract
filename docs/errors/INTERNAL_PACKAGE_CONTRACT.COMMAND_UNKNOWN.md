# INTERNAL_PACKAGE_CONTRACT.COMMAND_UNKNOWN

Code: `INTERNAL_PACKAGE_CONTRACT.COMMAND_UNKNOWN`

| Field      | Value                                     |
| ---------- | ----------------------------------------- |
| Category   | validation                                |
| Level      | info                                      |
| Message    | That command does not exist.              |
| Message id | internal_package_contract.command_unknown |
| Retry      | false                                     |

## What the reader can do

Run `internal-package-contract --help` to see the commands, then type one of them. (fix-input)

## What the developer does

Use a name from `--help`; the error names the closest match. Call the command from a package script, where a misspelling shows in review, and not from text typed at the prompt.
