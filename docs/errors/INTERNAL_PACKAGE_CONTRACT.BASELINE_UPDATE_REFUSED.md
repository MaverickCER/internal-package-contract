# INTERNAL_PACKAGE_CONTRACT.BASELINE_UPDATE_REFUSED

Code: `INTERNAL_PACKAGE_CONTRACT.BASELINE_UPDATE_REFUSED`

| Field      | Value                                                               |
| ---------- | ------------------------------------------------------------------- |
| Category   | conflict                                                            |
| Level      | info                                                                |
| Message    | The baseline was not updated, because that would move it backwards. |
| Message id | internal_package_contract.baseline_update_refused                   |
| Retry      | false                                                               |

## What the reader can do

Set package.json to a version that is not older than the committed baseline, then run `update-baseline` again. (fix-input)

## What the developer does

Give package.json a version that parses as major.minor.patch and is not older than the baseline's version. If the baseline records a version that does not parse, regenerate it from a known-good commit. Change the version through the release flow so it only moves forward.
