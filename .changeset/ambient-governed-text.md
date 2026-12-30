---
"@maverickcer/internal-package-contract": minor
---

`AmbientCapabilities` reads a needle built from literal pieces as the needle: `"process" + ".env"`, template parts,
`String.fromCharCode`, `process["en" + "v"]`, a computed property in a destructuring and `[..].join("")` all fail
like the plain spelling. Text that a child process runs (a `node -e` script, a CI runner template) is declared under
`"ambientCapabilities"."governedText"` with its file, lines or marker comments, capability, target process and a
reason. The check and `tool ambient` list each span as `governed: child-process text` and never count it as scanned
clean. An entry that matches nothing, or a span with no read in it, fails as stale with the fix.
