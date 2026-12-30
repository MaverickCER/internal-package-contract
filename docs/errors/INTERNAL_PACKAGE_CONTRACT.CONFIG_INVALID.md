# INTERNAL_PACKAGE_CONTRACT.CONFIG_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.CONFIG_INVALID`

| Field      | Value                                    |
| ---------- | ---------------------------------------- |
| Category   | configuration                            |
| Level      | info                                     |
| Message    | A file the contract reads is not valid.  |
| Message id | internal_package_contract.config_invalid |
| Retry      | false                                    |

## What the reader can do

Open the file the message names, fix what it points at, and run the command again. (fix-input)

## What the developer does

Fix the file the message names: it is not valid JSON or YAML, a field has the wrong type, or a required field is absent. Package.json, docs/surface.json, docs/skill.json, the landing page content, the adoption file, the declined-majors file and the size budgets are the usual ones. Edit these files by hand only for their own fields, and let the generators write the rest.
