---
"@maverickcer/internal-package-contract": patch
---

The managed `src/_ipc/no-node-fs.ts` passes typescript-eslint's strictTypeChecked lint: it reads the rule's options as
possibly absent.
