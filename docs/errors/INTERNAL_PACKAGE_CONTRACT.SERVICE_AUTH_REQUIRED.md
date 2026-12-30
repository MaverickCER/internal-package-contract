# INTERNAL_PACKAGE_CONTRACT.SERVICE_AUTH_REQUIRED

Code: `INTERNAL_PACKAGE_CONTRACT.SERVICE_AUTH_REQUIRED`

| Field      | Value                                                   |
| ---------- | ------------------------------------------------------- |
| Category   | authentication                                          |
| Level      | warning                                                 |
| Message    | A service the command calls needs a sign-in or a token. |
| Message id | internal_package_contract.service_auth_required         |
| Retry      | false                                                   |

## What the reader can do

Sign in to the service the message names (`gh auth login`, `coderabbit auth login`) or set its token, then run the command again. (sign-in)

## What the developer does

Sign in locally, or pass the token to CI through the job's environment (GH_TOKEN with `permissions: security-events: read`, the Socket key). The consumer passes the credential; the contract reads it from the environment and never stores it. A check that needs no sign-in to be useful records the missing key as an accepted environment exception.
