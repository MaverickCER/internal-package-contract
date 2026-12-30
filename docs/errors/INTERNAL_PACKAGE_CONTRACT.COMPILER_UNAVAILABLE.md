# INTERNAL_PACKAGE_CONTRACT.COMPILER_UNAVAILABLE

Code: `INTERNAL_PACKAGE_CONTRACT.COMPILER_UNAVAILABLE`

| Field      | Value                                          |
| ---------- | ---------------------------------------------- |
| Category   | unavailable                                    |
| Level      | info                                           |
| Message    | The TypeScript compiler API is not available.  |
| Message id | internal_package_contract.compiler_unavailable |
| Retry      | false                                          |

## What the reader can do

Install a TypeScript 5 or 6 compiler next to this package, then run the command again. (fix-input)

## What the developer does

Provide TypeScript 5 or 6: `npm install --save-dev typescript@npm:@typescript/typescript6`, which swaps `tsc` for `tsc6`. To keep TypeScript 7's `tsc`, also add `@typescript/native@npm:typescript@^7`. TypeScript 7 has no classic compiler API, which the scanners and the affected-scope analysis read.
