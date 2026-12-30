---
"@maverickcer/internal-package-contract": patch
---

`TypeDocConfig` fails on a `tsdoc.json` beside the tsconfig TypeDoc reads. TypeDoc 0.28 then replaces the bundled
`blockTags` with that file's tags and warns that it did, so a build that treats warnings as errors could never pass.
The message says to delete it, since the bundled list already holds `@error`, `@legalConsiderations` and `@tradeoffs`,
and names any block tag the file defines that the bundled list lacks.

To move: delete `tsdoc.json`. If the message names a tag, give `typedoc.json` a `blockTags` list that keeps every
bundled tag and adds it.
