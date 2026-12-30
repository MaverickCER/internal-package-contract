# INTERNAL_PACKAGE_CONTRACT.REPOSITORY_UNRESOLVED

Code: `INTERNAL_PACKAGE_CONTRACT.REPOSITORY_UNRESOLVED`

| Field      | Value                                                    |
| ---------- | -------------------------------------------------------- |
| Category   | configuration                                            |
| Level      | info                                                     |
| Message    | The GitHub owner and repository could not be worked out. |
| Message id | internal_package_contract.repository_unresolved          |
| Retry      | false                                                    |

## What the reader can do

Add a `repository` field to package.json, add an `origin` remote that points at GitHub, or pass `--owner <github owner>`. (fix-input)

## What the developer does

Set "repository" in package.json to the GitHub URL, or add the `origin` remote. Both are read; the remote is used when package.json names none. Keep "repository" in package.json so every command and check finds the same owner.
