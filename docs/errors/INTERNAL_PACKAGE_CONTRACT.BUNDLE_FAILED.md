# INTERNAL_PACKAGE_CONTRACT.BUNDLE_FAILED

Code: `INTERNAL_PACKAGE_CONTRACT.BUNDLE_FAILED`

| Field      | Value                                   |
| ---------- | --------------------------------------- |
| Category   | runtime                                 |
| Level      | info                                    |
| Message    | The built files could not be bundled.   |
| Message id | internal_package_contract.bundle_failed |
| Retry      | false                                   |

## What the reader can do

Build the package again, fix the import the message names, then run the command again. (fix-input)

## What the developer does

Build the package, then fix the import the message names: the bundle must resolve as an app would resolve it, and an IIFE bundle must assign an object to its global name. Keep the package's entry points free of imports an app's bundler cannot resolve.
