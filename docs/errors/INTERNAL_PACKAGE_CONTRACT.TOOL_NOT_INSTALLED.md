# INTERNAL_PACKAGE_CONTRACT.TOOL_NOT_INSTALLED

Code: `INTERNAL_PACKAGE_CONTRACT.TOOL_NOT_INSTALLED`

| Field      | Value                                         |
| ---------- | --------------------------------------------- |
| Category   | unavailable                                   |
| Level      | info                                          |
| Message    | A program the command needs is not installed. |
| Message id | internal_package_contract.tool_not_installed  |
| Retry      | false                                         |

## What the reader can do

Install the program the message names (for example git, gh, npm or Chrome), make sure it is on PATH, then run the command again. (fix-input)

## What the developer does

Install the program and put it on PATH. For the packages IPC depends on, run `npm install` so `node_modules/.bin` holds them; `npm run` puts that folder on PATH and a bare `node` call does not. List the system programs a package needs (git, gh, a browser) in its contributing guide, and install them in the CI image.
