---
"@maverickcer/internal-package-contract": patch
---

`Packaging` runs `publint run` on the tarball that `npm pack --ignore-scripts` makes, after `Tests`, as
`TypeResolution` does. It lints the file list and manifest a consumer installs, and the `prepare` script does not
run while other checks read `dist/`.
