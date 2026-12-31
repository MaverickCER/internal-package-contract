---
"@maverickcer/internal-package-contract": patch
---

The dependency ranges for the MaverickCER packages this one runs now admit their latest releases: `repo-contract`
`~0.16.0`, `data-cap` `^0.10.2` and `@maverickcer/env-cap` `^0.8.0`. The old ranges excluded them, so a consumer on
the current versions installed a second, older copy that these checks ran against. The release workflow now stops
before `npm publish` when any such range excludes the latest published version, and names the range to write.
