# INTERNAL_PACKAGE_CONTRACT.NETWORK_UNREACHABLE

Code: `INTERNAL_PACKAGE_CONTRACT.NETWORK_UNREACHABLE`

| Field      | Value                                            |
| ---------- | ------------------------------------------------ |
| Category   | network                                          |
| Level      | warning                                          |
| Message    | A service could not be reached over the network. |
| Message id | internal_package_contract.network_unreachable    |
| Retry      | true                                             |

## What the reader can do

Check the network connection and any proxy, then run the command again. (check-connection)

## What the developer does

Check that this machine can reach the host the message names (registry.npmjs.org, the Socket API, GitHub, an external link). The contract's outbound hosts are listed in the Outbound connections section of SECURITY.md. Where a host is blocked on purpose, record an environment exception for the check that needs it; it warns locally and fails under `--strict` until a record accepts it.
