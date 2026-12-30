# INTERNAL_PACKAGE_CONTRACT.FILE_NOT_FOUND

Code: `INTERNAL_PACKAGE_CONTRACT.FILE_NOT_FOUND`

| Field      | Value                                          |
| ---------- | ---------------------------------------------- |
| Category   | not-found                                      |
| Level      | info                                           |
| Message    | A file or folder the command needs is missing. |
| Message id | internal_package_contract.file_not_found       |
| Retry      | false                                          |

## What the reader can do

Create or build what the message names, then run the command again. (fix-input)

## What the developer does

Create the file or folder the message names, or run the step that builds it first (for example the package build, the tests with coverage, or `size --json`). Run the commands in the order the scripts list, so a built file exists before the command that reads it.
