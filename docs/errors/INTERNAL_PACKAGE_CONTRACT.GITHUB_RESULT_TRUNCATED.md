# INTERNAL_PACKAGE_CONTRACT.GITHUB_RESULT_TRUNCATED

Code: `INTERNAL_PACKAGE_CONTRACT.GITHUB_RESULT_TRUNCATED`

| Field      | Value                                                                   |
| ---------- | ----------------------------------------------------------------------- |
| Category   | resource-exhausted                                                      |
| Level      | info                                                                    |
| Message    | GitHub returned more results than the command reads, so it judged none. |
| Message id | internal_package_contract.github_result_truncated                       |
| Retry      | false                                                                   |

## What the reader can do

Close or dismiss alerts until the open count is under the limit the message names, then run the command again. (fix-input)

## What the developer does

Reduce the open results below the limit the message names. The command refuses to judge a cut-off list, because a missing page could hide the one finding that matters. Review alerts as they appear, so the count never reaches the limit.
