---
"@maverickcer/internal-package-contract": patch
---

`node-floor` finds the packed tarball in the folder it packed to, so a package whose own scripts print while it packs
no longer stops the command with a JSON error.
