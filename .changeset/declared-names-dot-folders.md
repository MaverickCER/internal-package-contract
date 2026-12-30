---
"@maverickcer/internal-package-contract": patch
---

`listDeclaredNames` (security kit) reads source in dot-named folders under the source directory, such as
`.generated/`. Before, it skipped every folder whose name starts with a dot, so names declared there were missing
from what `detectInheritedReads` checks. It now skips exactly the folders the naming scan skips: `node_modules`,
`fixtures`, `dist`, `.git` and Stryker's sandbox copies.
