---
"@maverickcer/internal-package-contract": patch
---

`init` in an existing package goes on to `doctor` when `generate` needs something `package.json` does not say yet, such
as the author's name or the `ecosystem` summary. `doctor` lists what to add. Before, `init` stopped there with exit 1.

Nothing to move.
