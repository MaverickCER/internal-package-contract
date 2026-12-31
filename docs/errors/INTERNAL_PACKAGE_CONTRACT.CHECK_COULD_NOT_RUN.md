# INTERNAL_PACKAGE_CONTRACT.CHECK_COULD_NOT_RUN

Code: `INTERNAL_PACKAGE_CONTRACT.CHECK_COULD_NOT_RUN`

| Field      | Value                                         |
| ---------- | --------------------------------------------- |
| Category   | runtime                                       |
| Level      | info                                          |
| Message    | A check could not run, so it judged nothing.  |
| Message id | internal_package_contract.check_could_not_run |
| Retry      | unknown                                       |

## What the reader can do

Read the reason the message gives, fix it, and run the check again. (fix-input)

## What the developer does

Fix the reason the message gives: the check's wrapper script reported `{ ok: false }`, or evidence the check needs (a test report, a coverage file) is absent. The check fails closed, because a run that judged nothing must not read as a pass. Run the checks in their declared order, so each one's input exists.
