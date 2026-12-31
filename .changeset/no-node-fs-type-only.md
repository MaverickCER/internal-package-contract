---
"@maverickcer/internal-package-contract": patch
---

The managed `no-node-fs` rule (`runtime/no-node-fs.ts`) is a plain rule object that imports only types from
`@typescript-eslint/utils`, so a package's copy loads without that package installed. Its options, messages and
documentation URL are unchanged. `sync` brings the new copy into each package.
