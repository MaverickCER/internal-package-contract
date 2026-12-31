# INTERNAL_PACKAGE_CONTRACT.FILE_WRITE_FAILED

Code: `INTERNAL_PACKAGE_CONTRACT.FILE_WRITE_FAILED`

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| Category   | runtime                                     |
| Level      | error                                       |
| Message    | A file could not be written.                |
| Message id | internal_package_contract.file_write_failed |
| Retry      | unknown                                     |

## What the reader can do

Check that the file is writable and that the disk has room, then run the command again. (retry)

## What the developer does

Check permissions and free space for the path the message names. `add` writes every file together and puts each one back when a write fails, so a failure leaves the tree as it was. Keep generated and registry files out of read-only mounts.
