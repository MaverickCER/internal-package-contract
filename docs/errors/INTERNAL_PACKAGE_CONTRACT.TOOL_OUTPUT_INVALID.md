# INTERNAL_PACKAGE_CONTRACT.TOOL_OUTPUT_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.TOOL_OUTPUT_INVALID`

| Field      | Value                                              |
| ---------- | -------------------------------------------------- |
| Category   | serialization                                      |
| Level      | info                                               |
| Message    | A tool printed output the contract could not read. |
| Message id | internal_package_contract.tool_output_invalid      |
| Retry      | false                                              |

## What the reader can do

Run the command the message names, read what it prints, fix its own error, then run the check again. (fix-input)

## What the developer does

Run the tool by hand and read its output. A crash that leaves a stack trace on stderr and nothing on stdout is the usual cause, and so is an old version of the tool that prints a different shape. Keep the tools at the versions the contract installs, so their output keeps the shape the checks read.
