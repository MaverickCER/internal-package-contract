---
"@maverickcer/internal-package-contract": minor
---

Breaking: exported names follow the naming rules. Functions start with a verb (`expectationOf` is now
`getExpectation`), constants are in capitals, and a function that took more than three parameters takes one options
object. 238 exported names, members and options are renamed, with no aliases left behind. MIGRATING.md, "Exported
names follow the naming rules", lists every old name, its new name and the subpath it is imported from.
