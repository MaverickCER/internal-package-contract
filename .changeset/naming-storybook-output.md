---
"@maverickcer/internal-package-contract": patch
---

`Naming` no longer reads built Storybook output, `storybook-static/` (Storybook's default output folder) and
`docs/storybook/`, which held thousands of generated names no one can rename. The list of generated folders is fixed
in IPC and cannot be extended from a package, so it cannot be used to hide source.
