---
"@maverickcer/internal-package-contract": patch
---

`SecurityDevDeps` reads an optional `reviewed` record on an entry of `.repo-contract/dev-advisories.json`: the
advisory ids and copies npm audit reported, the reason the advisory stays and what sends it back for review. The
check keeps the record when it rewrites the file, lists the reason, and fails when npm audit reports an advisory or a
copy the record does not name. A review never extends the frame.
