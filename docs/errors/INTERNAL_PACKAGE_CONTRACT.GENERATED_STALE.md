# INTERNAL_PACKAGE_CONTRACT.GENERATED_STALE

Code: `INTERNAL_PACKAGE_CONTRACT.GENERATED_STALE`

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| Category   | integrity                                   |
| Level      | info                                        |
| Message    | A generated or managed file is out of date. |
| Message id | internal_package_contract.generated_stale   |
| Retry      | false                                       |

## What the reader can do

Run the command the message names (for example `internal-package-contract generate`) and commit the result. (fix-input)

## What the developer does

Run the command the message names and commit what it writes. The `--check` modes compare the committed text with what the generator would write, so the fix is always to regenerate, never to edit by hand. Run the generators in the `version` and release scripts, so no commit leaves them behind.
