---
"@maverickcer/internal-package-contract": minor
---

Breaking: the bundled TypeDoc configuration and the Markdown report set `excludeInternal: true`, so the API site and
report leave out exports tagged `@internal`, as a build with `stripInternal` leaves them out of the types.
`TypeDocConfig` fails when the effective `excludeInternal` is false or unset, when a `modifierTags` list leaves out
`@internal`, when a package.json script passes `--excludeInternal false`, and when a page of the committed
`docs/api-report/` carries TypeDoc's `Internal` flag. Each message names the file or script. A report folder or page
that cannot be read fails rather than passing.
