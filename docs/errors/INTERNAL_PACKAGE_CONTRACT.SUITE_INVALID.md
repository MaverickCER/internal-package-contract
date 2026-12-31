# INTERNAL_PACKAGE_CONTRACT.SUITE_INVALID

Code: `INTERNAL_PACKAGE_CONTRACT.SUITE_INVALID`

| Field      | Value                                                  |
| ---------- | ------------------------------------------------------ |
| Category   | configuration                                          |
| Level      | info                                                   |
| Message    | A benchmark suite is not valid or could not be loaded. |
| Message id | internal_package_contract.suite_invalid                |
| Retry      | false                                                  |

## What the reader can do

Fix each problem the message lists in the suite, then run the command again. (fix-input)

## What the developer does

Fix each listed problem in `benchmarks/<suite>/suite.mjs`. A suite exports its definition as default and only declares its benchmarks at the top level: start servers and timers inside a benchmark, and never call `process.exit`. The loader stops a suite that has not loaded after its time limit.
