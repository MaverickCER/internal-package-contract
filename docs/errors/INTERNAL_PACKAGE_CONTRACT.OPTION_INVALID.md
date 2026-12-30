# INTERNAL_PACKAGE_CONTRACT.OPTION_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.OPTION_INVALID`

| Field      | Value                                    |
| ---------- | ---------------------------------------- |
| Category   | configuration                            |
| Level      | info                                     |
| Message    | A setting of the contract is not valid.  |
| Message id | internal_package_contract.option_invalid |
| Retry      | false                                    |

## What the reader can do

Open the setting the message names, set a value it allows, and run the command again. (fix-input)

## What the developer does

Fix the setting the message names: a key under "internal-package-contract" in package.json, an optional check name, `IPC_LOGS`, `IPC_MUTATION_SHARD` or `ambientCapabilities`. The message lists the values it accepts. Keep every setting in package.json, where the contract reads and validates it, and set an environment variable only for one run.
