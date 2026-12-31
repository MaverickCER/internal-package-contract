# INTERNAL_PACKAGE_CONTRACT.API_EXTRACTOR_FAILED

Code: `INTERNAL_PACKAGE_CONTRACT.API_EXTRACTOR_FAILED`

| Field      | Value                                          |
| ---------- | ---------------------------------------------- |
| Category   | runtime                                        |
| Level      | info                                           |
| Message    | API Extractor reported errors for the package. |
| Message id | internal_package_contract.api_extractor_failed |
| Retry      | false                                          |

## What the reader can do

Read the `[api-extractor]` lines printed above, fix what they report, build the package, then run the command again. (fix-input)

## What the developer does

Fix the errors API Extractor printed (usually a missing export, an unresolved type or a bad TSDoc tag), build, and run again. Build before the api-contract check, and keep the public types exported, so the extractor reads the same entry point each time.
