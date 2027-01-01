---
"@maverickcer/internal-package-contract": patch
---

`ipc/no-network` allows reading what `navigator` holds that sends nothing, such as `navigator.clipboard`,
`navigator.language` and `navigator.globalPrivacyControl`. It reports every other member, one it cannot read, and
`navigator` passed on, exported or taken out by a rest element.
